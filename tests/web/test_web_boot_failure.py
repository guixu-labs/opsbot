# Copyright (c) 2026 Workflow Controller Contributors
#
# Licensed under the MIT License (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://opensource.org/licenses/MIT
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Web 第二实例启动失败时的诊断响应测试。"""

from __future__ import annotations

from fastapi.testclient import TestClient

from workflow_controller.web.app import create_app


def test_boot_failure_serves_status_and_diagnostic_response(monkeypatch, tmp_path) -> None:
    """实例锁失败的第二实例保留诊断服务，并返回用户可读错误。"""
    app = create_app()

    def fake_mount_spa(app):
        @app.get("/{full_path:path}")
        async def spa(full_path: str) -> str:
            return "spa"

    monkeypatch.setattr("workflow_controller.web.app.mount_spa", fake_mount_spa)

    async def fail_boot(*args, **kwargs):
        raise RuntimeError("检测到 test-dir 下已有 controller 实例运行，拒绝启动")

    monkeypatch.setattr("workflow_controller.api.core_api.boot", fail_boot)
    with TestClient(app) as client, monkeypatch.context() as patch:
        patch.setattr("pathlib.Path.cwd", lambda: tmp_path)
        status = client.get("/api/v1/boot/status")
        session = client.get("/api/v1/sessions")

    assert status.status_code == 503
    assert status.json() == {
        "error": "该目录已有另一个 controller 实例运行",
        "detail": "检测到 test-dir 下已有 controller 实例运行，拒绝启动",
    }
    assert session.status_code == 503
    assert session.json()["error"] == "该目录已有另一个 controller 实例运行"
    assert client.get("/").status_code == 200
