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

"""Web 启动状态诊断路由。"""

from __future__ import annotations

from fastapi import APIRouter, Request

router = APIRouter()


@router.get("/boot/status")
async def boot_status(request: Request) -> dict[str, str | None]:
    """返回 Web 启动错误，供前端初始化前展示。"""
    return {"error": getattr(request.app.state, "boot_error", None)}
