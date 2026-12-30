<!--
  Copyright (c) 2026 Workflow Controller Contributors

  Licensed under the MIT License (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://opensource.org/licenses/MIT

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
-->

<script setup lang="ts">
import { NButton, NCheckbox, NDynamicTags, NFlex, NFormItem, NInput, NInputNumber, NText } from 'naive-ui'

const fields = defineModel<Record<string, any>>({ required: true })
</script>

<template>
  <strong>文件快照</strong>
  <n-form-item label="快照保存目录" :show-feedback="false">
    <n-input v-model:value="fields.snapshot_dir" placeholder="输入目录路径" />
  </n-form-item>
  <n-form-item label="排除规则（留空使用默认规则）" :show-feedback="false">
    <n-dynamic-tags v-model:value="fields.ignore">
      <template #trigger="{ activate, disabled }">
        <n-button size="small" :disabled="disabled" @click="activate">添加排除规则</n-button>
      </template>
    </n-dynamic-tags>
  </n-form-item>
  <n-form-item label="创建快照超时（秒）" :show-feedback="false">
    <n-input-number v-model:value="fields.snapshot_timeout_seconds" :min="0" />
  </n-form-item>
  <n-checkbox v-model:checked="fields.snapshot_git_state">同时保存 Git 历史和仓库状态</n-checkbox>
  <n-form-item label="Git 数据大小上限（MB）" :show-feedback="false">
    <n-flex vertical :size="4">
      <n-input-number v-model:value="fields.snapshot_git_state_max_mb" :disabled="!fields.snapshot_git_state" :min="0" :precision="0" />
      <n-text depth="3">超过上限时只保存项目文件。设为 0 表示不限大小。</n-text>
    </n-flex>
  </n-form-item>

  <strong>临时目录清理</strong>
  <n-checkbox v-model:checked="fields.reaper_enabled">启动时清理不再使用的回放临时目录</n-checkbox>
  <n-form-item label="临时目录保留天数" :show-feedback="false">
    <n-input-number v-model:value="fields.reaper_max_age_days" :disabled="!fields.reaper_enabled" :min="0" />
  </n-form-item>

  <template v-if="fields.reconstruct">
    <strong>会话重建</strong>
    <n-checkbox v-model:checked="fields.reconstruct.enabled">允许从数据库重建会话</n-checkbox>
    <n-text depth="3">重建时会重新执行修改文件等命令，跳过只读命令。</n-text>
    <n-form-item label="单条命令超时（秒，0 表示不限）" :show-feedback="false">
      <n-input-number v-model:value="fields.reconstruct.bash_timeout_seconds" :min="0" placeholder="不限时" />
    </n-form-item>
    <n-checkbox v-model:checked="fields.reconstruct.git_hash_fidelity">保留原提交的作者和时间，尽量保持 Git 提交编号不变</n-checkbox>
    <n-form-item label="最多回放的工具调用次数（0 表示不限）" :show-feedback="false">
      <n-input-number v-model:value="fields.reconstruct.max_replay_tool_calls" :min="0" :precision="0" />
    </n-form-item>
    <n-form-item label="OpenCode 数据库模板路径" :show-feedback="false">
      <n-input v-model:value="fields.reconstruct.source_opencode_db" placeholder="留空使用默认数据库" />
    </n-form-item>
  </template>
</template>
