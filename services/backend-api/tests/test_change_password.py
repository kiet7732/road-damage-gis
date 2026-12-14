from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import get_settings
from app.database import get_connection, init_database
from app.main import app
from app.modules.auth.security import hash_password


class ChangePasswordWorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.temp_dir.name) / "test_change_password.db"
        self.upload_dir = Path(self.temp_dir.name) / "uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)

        os.environ["BACKEND_DATABASE_PATH"] = str(self.db_path)
        os.environ["BACKEND_UPLOAD_DIR"] = str(self.upload_dir)
        get_settings.cache_clear()
        init_database()

        self.client = TestClient(app)

        with get_connection() as conn:
            conn.execute(
                """
                INSERT INTO users (id, email, password_hash, full_name, role, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))
                """,
                (
                    "usr-admin-1",
                    "admin.cp@roadgis.local",
                    hash_password("Admin@Old123"),
                    "Cán bộ Quản trị",
                    "admin",
                ),
            )
            conn.execute(
                """
                INSERT INTO users (id, email, password_hash, full_name, role, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))
                """,
                (
                    "usr-reporter-1",
                    "reporter.cp@roadgis.local",
                    hash_password("Citizen@Old123"),
                    "Người dân Phản ánh",
                    "reporter",
                ),
            )
            conn.commit()

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def _login(self, email: str, password: str, context: str = "web-admin") -> str:
        res = self.client.post(
            "/api/auth/login",
            json={"email": email, "password": password},
            headers={"X-Auth-Context": context},
        )
        self.assertEqual(res.status_code, 200, f"Login failed for {email}: {res.text}")
        data = res.json()
        return data["accessToken"]

    def test_unauthenticated_change_password_rejected(self) -> None:
        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "AnyPassword", "newPassword": "NewPassword123"},
        )
        self.assertEqual(res.status_code, 401)

    def test_wrong_current_password_rejected(self) -> None:
        token = self._login("admin.cp@roadgis.local", "Admin@Old123", context="web-admin")
        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "WrongCurrentPassword", "newPassword": "NewPassword@123"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(res.status_code, 400)
        response_text = res.text
        self.assertIn("Mật khẩu hiện tại không chính xác", response_text)

    def test_new_password_same_as_current_rejected(self) -> None:
        token = self._login("admin.cp@roadgis.local", "Admin@Old123", context="web-admin")
        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "Admin@Old123", "newPassword": "Admin@Old123"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(res.status_code, 400)
        response_text = res.text
        self.assertIn("không được trùng", response_text)

    def test_new_password_too_short_rejected(self) -> None:
        token = self._login("admin.cp@roadgis.local", "Admin@Old123", context="web-admin")
        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "Admin@Old123", "newPassword": "123"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertIn(res.status_code, [400, 422])

    def test_change_password_success_and_login_with_new_password(self) -> None:
        # 1. Login with current password
        old_token = self._login("admin.cp@roadgis.local", "Admin@Old123", context="web-admin")

        # 2. Change password
        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "Admin@Old123", "newPassword": "Admin@New456"},
            headers={"Authorization": f"Bearer {old_token}"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("thành công", res.text)

        # 3. Old password should fail
        fail_res = self.client.post(
            "/api/auth/login",
            json={"email": "admin.cp@roadgis.local", "password": "Admin@Old123"},
            headers={"X-Auth-Context": "web-admin"},
        )
        self.assertEqual(fail_res.status_code, 401)

        # 4. New password should succeed
        new_token = self._login("admin.cp@roadgis.local", "Admin@New456", context="web-admin")
        self.assertTrue(bool(new_token))

    def test_mobile_reporter_change_password_flow(self) -> None:
        token = self._login("reporter.cp@roadgis.local", "Citizen@Old123", context="mobile-app")

        # Change password using mobile-style payload
        res = self.client.post(
            "/api/auth/change-password",
            json={"current_password": "Citizen@Old123", "new_password": "Citizen@New456"},
            headers={
                "Authorization": f"Bearer {token}",
                "X-Auth-Context": "mobile-app",
            },
        )
        self.assertEqual(res.status_code, 200)

        # Login with new password on mobile context
        new_token = self._login("reporter.cp@roadgis.local", "Citizen@New456", context="mobile-app")
        self.assertTrue(bool(new_token))

    def test_refresh_rejects_locked_or_revoked_user_and_register_handles_pg_unique_error(self) -> None:
        from datetime import datetime, timedelta, timezone
        from unittest.mock import patch
        from pydantic import ValidationError
        from app.config import Settings
        from app.database import get_connection

        # 1. Production JWT default secret rejected
        with self.assertRaises(ValidationError):
            Settings(APP_ENV="production", JWT_SECRET_KEY="change-me-in-production")

        # 2. Refresh rejects locked user (is_active=0)
        login_res = self.client.post(
            "/api/auth/login",
            json={"email": "reporter.cp@roadgis.local", "password": "Citizen@Old123"},
            headers={"X-Auth-Context": "mobile-app"},
        )
        self.assertEqual(login_res.status_code, 200)
        refresh_tok = login_res.json()["refreshToken"]

        with get_connection() as conn:
            conn.execute(
                "UPDATE users SET is_active = 0 WHERE email = ?",
                ("reporter.cp@roadgis.local",),
            )

        locked_refresh = self.client.post(
            "/api/auth/refresh",
            json={"refreshToken": refresh_tok},
            headers={"X-Auth-Context": "mobile-app"},
        )
        self.assertEqual(locked_refresh.status_code, 403, locked_refresh.text)

        # 3. Refresh rejects token issued before auth_revoked_at
        with get_connection() as conn:
            conn.execute(
                "UPDATE users SET is_active = 1 WHERE email = ?",
                ("reporter.cp@roadgis.local",),
            )
        login_res2 = self.client.post(
            "/api/auth/login",
            json={"email": "reporter.cp@roadgis.local", "password": "Citizen@Old123"},
            headers={"X-Auth-Context": "mobile-app"},
        )
        self.assertEqual(login_res2.status_code, 200)
        refresh_tok2 = login_res2.json()["refreshToken"]

        future_revoked = (datetime.now(timezone.utc) + timedelta(seconds=5)).isoformat()
        with get_connection() as conn:
            conn.execute(
                "UPDATE users SET auth_revoked_at = ? WHERE email = ?",
                (future_revoked, "reporter.cp@roadgis.local"),
            )

        revoked_refresh = self.client.post(
            "/api/auth/refresh",
            json={"refreshToken": refresh_tok2},
            headers={"X-Auth-Context": "mobile-app"},
        )
        self.assertEqual(revoked_refresh.status_code, 401, revoked_refresh.text)

        # 4. Postgres UniqueViolation-style IntegrityError maps to 409 on register
        class UniqueViolation(Exception):
            sqlstate = "23505"

        with patch(
            "app.modules.auth.repository.AuthRepository.create_user",
            side_effect=UniqueViolation("duplicate key value"),
        ):
            reg_res = self.client.post(
                "/api/auth/register",
                json={
                    "fullName": "Race User",
                    "email": "race.unique@roadgis.local",
                    "password": "Password@123",
                    "phone": "0909888777",
                },
            )
            self.assertEqual(reg_res.status_code, 409, reg_res.text)

    def test_whitespace_passwords_and_missing_change_password_fields_return_422(self) -> None:
        reg_blank = self.client.post(
            "/api/auth/register",
            json={
                "fullName": "Blank Pass User",
                "email": "blank.pass@roadgis.local",
                "password": "      ",
            },
        )
        self.assertEqual(reg_blank.status_code, 422, reg_blank.text)

        login_blank = self.client.post(
            "/api/auth/login",
            json={"email": "reporter.cp@roadgis.local", "password": "      "},
            headers={"X-Auth-Context": "mobile-app"},
        )
        self.assertEqual(login_blank.status_code, 422, login_blank.text)

        token = self._login("reporter.cp@roadgis.local", "Citizen@Old123", context="mobile-app")
        missing_change = self.client.post(
            "/api/auth/change-password",
            json={},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(missing_change.status_code, 422, missing_change.text)

        blank_change = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "Citizen@Old123", "newPassword": "      "},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(blank_change.status_code, 422, blank_change.text)

    def test_login_brute_force_rate_limit_blocks_after_threshold(self) -> None:
        from app.modules.auth.router import LOGIN_MAX_FAILED_ATTEMPTS, _reset_login_rate_limits

        _reset_login_rate_limits()
        try:
            for _ in range(LOGIN_MAX_FAILED_ATTEMPTS):
                res = self.client.post(
                    "/api/auth/login",
                    json={"email": "reporter.cp@roadgis.local", "password": "WrongPassword@999"},
                    headers={"X-Auth-Context": "mobile-app"},
                )
                self.assertEqual(res.status_code, 401, res.text)

            blocked = self.client.post(
                "/api/auth/login",
                json={"email": "reporter.cp@roadgis.local", "password": "Citizen@Old123"},
                headers={"X-Auth-Context": "mobile-app"},
            )
            self.assertEqual(blocked.status_code, 429, blocked.text)
            self.assertIn("quá nhiều lần", blocked.text)
        finally:
            _reset_login_rate_limits()

    def test_change_password_revokes_older_tokens_and_returns_rotated_tokens(self) -> None:
        from datetime import datetime, timedelta, timezone
        import jwt
        from app.config import get_settings

        token = self._login("reporter.cp@roadgis.local", "Citizen@Old123", context="mobile-app")

        # Short wrong currentPassword should return clean 400 (not English 422)
        short_wrong = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "123", "newPassword": "Citizen@Rotated123"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(short_wrong.status_code, 400, short_wrong.text)

        # Simulate an older token issued on another device 10 seconds ago
        settings = get_settings()
        old_iat = int((datetime.now(timezone.utc) - timedelta(seconds=10)).timestamp())
        old_device_token = jwt.encode(
            {
                "sub": "usr-reporter-1",
                "email": "reporter.cp@roadgis.local",
                "role": "reporter",
                "type": "access",
                "iat": old_iat,
                "exp": old_iat + 3600,
            },
            settings.jwt_secret_key,
            algorithm=settings.jwt_algorithm,
        )

        res = self.client.post(
            "/api/auth/change-password",
            json={"currentPassword": "Citizen@Old123", "newPassword": "Citizen@Rotated123"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertTrue(body.get("accessToken"))
        self.assertTrue(body.get("refreshToken"))

        # Rotated token works immediately
        me_ok = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {body['accessToken']}"},
        )
        self.assertEqual(me_ok.status_code, 200, me_ok.text)

        # Older device token is revoked (401)
        me_revoked = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {old_device_token}"},
        )
        self.assertEqual(me_revoked.status_code, 401, me_revoked.text)

        # Both POST and PATCH /api/notifications/read-all succeed
        post_read = self.client.post(
            "/api/notifications/read-all",
            headers={"Authorization": f"Bearer {body['accessToken']}"},
        )
        self.assertEqual(post_read.status_code, 200, post_read.text)
        patch_read = self.client.patch(
            "/api/notifications/read-all",
            headers={"Authorization": f"Bearer {body['accessToken']}"},
        )
        self.assertEqual(patch_read.status_code, 200, patch_read.text)
