package com.guantou.mcsim.nativeui.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.guantou.mcsim.nativeui.model.AppState
import com.guantou.mcsim.nativeui.model.Panel

/**
 * 原生界面的骨架：顶部工具栏两行（指令链 + 动作 / 面板切换 + 文件），中间按宽度分栏，
 * 底部状态条。宽度够（平板、横屏）就还原页面的四栏；不够就退成单面板 + 面板切换。
 */
@Composable
fun MCSimApp(
    state: AppState,
    onOpen: () -> Unit,
    onSave: () -> Unit,
    onSaveAs: () -> Unit,
    onExport: (String) -> Unit,
    onOpenClassic: () -> Unit,
) {
    MCSimTheme(state.theme) {
        val colors = LocalMCSim.current
        BoxWithConstraints(Modifier.fillMaxSize().background(colors.editor.background)) {
            val wide = maxWidth >= 720.dp
            Column(Modifier.fillMaxSize()) {
                CommandBar(state, onOpen, onSave, onSaveAs, onExport)
                Divider()
                PanelBar(state, wide)
                Divider()
                Box(Modifier.weight(1f)) {
                    if (wide) WideBody(state) else NarrowBody(state, onOpenClassic)
                }
                StatusBar(state)
            }
        }
    }
}

/* ------------------------------------------------------------------ 工具栏 */

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CommandBar(
    state: AppState,
    onOpen: () -> Unit,
    onSave: () -> Unit,
    onSaveAs: () -> Unit,
    onExport: (String) -> Unit,
) {
    val colors = LocalMCSim.current
    var chainMenu by remember { mutableStateOf(false) }
    var moreMenu by remember { mutableStateOf(false) }
    var pluginMenu by remember { mutableStateOf(false) }
    val chainLabel = state.selectedChain ?: "全部链 (${state.chains.size})"

    Column(Modifier.fillMaxWidth().background(colors.panel)) {
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 5.dp, vertical = 3.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Box {
                ToolButton("命令链 $chainLabel ▾", { chainMenu = true })
                DropdownMenu(expanded = chainMenu, onDismissRequest = { chainMenu = false }) {
                    DropdownMenuItem(text = { Text("全部链") }, onClick = { state.chooseChain(null); chainMenu = false })
                    state.chains.forEach { c ->
                        DropdownMenuItem(
                            text = { Text("${c.title}  ·  ${c.blocks} 个方块") },
                            onClick = { state.chooseChain(c.name); chainMenu = false },
                        )
                    }
                }
            }
            ToolButton("运行一次", { state.runOnce() }, enabled = state.loaded)
            ToolButton("激活", { state.activate() }, enabled = state.loaded, active = state.playing)
            ToolButton("停用", { state.deactivate() }, enabled = state.loaded)
            ToolButton("+1 刻", { state.advance(1) }, enabled = state.loaded)
            ToolButton("+20 刻", { state.advance(20) }, enabled = state.loaded)
            ToolButton("单步", { state.step() }, enabled = state.loaded)
            ToolButton(if (state.playing) "暂停" else "播放", { state.togglePlay() }, enabled = state.loaded, active = state.playing)
            ToolButton("${state.tps}/秒", { state.updateTps(nextTps(state.tps)) }, enabled = state.loaded)
            ToolButton("重置", { state.reset() }, enabled = state.loaded)
            Box {
                ToolButton("更多 ▾", { moreMenu = true })
                DropdownMenu(expanded = moreMenu, onDismissRequest = { moreMenu = false }) {
                    DropdownMenuItem(text = { Text("重载脚本") }, onClick = { state.reload(); moreMenu = false })
                    DropdownMenuItem(text = { Text("导出指令") }, onClick = { onExport("commands"); moreMenu = false })
                    DropdownMenuItem(text = { Text("导出清单") }, onClick = { onExport("manifest"); moreMenu = false })
                    DropdownMenuItem(text = { Text("导出函数") }, onClick = { onExport("functions"); moreMenu = false })
                    DropdownMenuItem(text = { Text("另存为…") }, onClick = { onSaveAs(); moreMenu = false })
                }
            }
        }
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 5.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Panel.values().filter { it != Panel.Plugin }.forEach { p ->
                ToolButton(p.label, { state.showPanel(p) }, active = state.panel == p)
            }
            Box {
                ToolButton(
                    (state.pluginTitle.takeIf { state.pluginId != null }?.let { "插件 · $it" } ?: "插件") + " ▾",
                    { pluginMenu = true },
                    active = state.pluginId != null,
                )
                DropdownMenu(expanded = pluginMenu, onDismissRequest = { pluginMenu = false }) {
                    PLUGINS.forEach { (id, label) ->
                        DropdownMenuItem(
                            text = { Text(label) },
                            onClick = {
                                state.openPlugin(id)
                                pluginMenu = false
                            },
                        )
                    }
                    if (state.pluginId != null) {
                        DropdownMenuItem(text = { Text("关闭插件面板") }, onClick = { state.closePlugin(); pluginMenu = false })
                    }
                }
            }
            Spacer(Modifier.width(8.dp))
            ToolButton("打开", onOpen)
            ToolButton("保存", onSave, active = state.dirty)
            ToolButton("另存", onSaveAs)
        }
    }
}

/** 和引擎侧 `panelList()` 一致；标题用中文，id 保持稳定。 */
private val PLUGINS = listOf(
    "ai" to "AI 助手",
    "chains" to "命令方块",
    "particles" to "粒子",
    "nxtree" to "nx 树",
    "fmbe" to "FMBE",
    "sdbe" to "SDBE",
    "scoreboard" to "记分板",
    "structures" to "结构",
    "tests" to "测试",
    "profile" to "性能",
    "importer" to "导入器",
)

/** 播放速度在这些值之间循环，省掉一个滑杆。 */
private fun nextTps(current: Int): Int = when (current) {
    5 -> 10
    10 -> 20
    20 -> 50
    50 -> 100
    else -> 5
}

@Composable
private fun PanelBar(state: AppState, wide: Boolean) {
    val colors = LocalMCSim.current
    Row(
        Modifier.fillMaxWidth().background(colors.panelAlt).padding(horizontal = 10.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            state.fileName + if (state.dirty) " •" else "",
            color = if (state.dirty) colors.warn else colors.editor.text,
            fontFamily = colors.mono,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        Spacer(Modifier.width(10.dp))
        val chainInfo = state.chains.joinToString(" · ") { "${it.title}(${it.blocks})" }.ifEmpty { "没有命令链" }
        Text(chainInfo, color = colors.editor.gutterText, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.weight(1f))
        if (state.diagnostics.isNotEmpty()) {
            Text("${state.diagnostics.size} 条诊断", color = colors.bad, fontSize = 11.sp)
        } else if (state.loaded) {
            Text("无诊断", color = colors.ok, fontSize = 11.sp)
        }
    }
}

/* ------------------------------------------------------------------ 主体 */

@Composable
private fun WideBody(state: AppState) {
    if (state.pluginId != null) {
        Row(Modifier.fillMaxSize()) {
            ScriptPane(state, Modifier.weight(1.6f).fillMaxHeight())
            VDivider()
            PluginPane(state, Modifier.weight(2.4f).fillMaxHeight())
        }
        return
    }
    Row(Modifier.fillMaxSize()) {
        ScriptPane(state, Modifier.weight(2.1f).fillMaxHeight())
        VDivider()
        Column(Modifier.weight(1.05f).fillMaxHeight()) {
            SectionTitle("执行记录")
            LogPanel(state.logs, Modifier.weight(1f))
            Divider()
            ConsolePanel(state.logs, state::command, Modifier.weight(0.75f).fillMaxWidth())
        }
        VDivider()
        Column(Modifier.weight(1.15f).fillMaxHeight()) {
            SectionTitle("世界", trailing = { ToolButton("刷新", { state.refreshWorld() }) })
            WorldPanel(
                world = state.world,
                selected = state.selectedEntity,
                onSelect = state::selectEntity,
                onRefresh = state::refreshWorld,
                modifier = Modifier.weight(1.3f),
            )
            Divider()
            InspectorPanel(state.selectedEntity, Modifier.weight(0.8f).fillMaxWidth())
        }
    }
}

@Composable
private fun NarrowBody(state: AppState, onOpenClassic: () -> Unit) {
    when (state.panel) {
        Panel.Editor -> ScriptPane(state, Modifier.fillMaxSize())
        Panel.World -> Column(Modifier.fillMaxSize()) {
            WorldPanel(
                world = state.world,
                selected = state.selectedEntity,
                onSelect = state::selectEntity,
                onRefresh = state::refreshWorld,
                modifier = Modifier.weight(1.4f),
            )
            Divider()
            InspectorPanel(state.selectedEntity, Modifier.weight(0.6f).fillMaxWidth())
        }
        Panel.Log -> Column(Modifier.fillMaxSize()) {
            SectionTitle("执行记录")
            LogPanel(state.logs, Modifier.weight(1f))
        }
        Panel.Console -> Column(Modifier.fillMaxSize()) {
            SectionTitle("聊天 / 终端")
            ConsolePanel(state.logs, state::command, Modifier.weight(1f))
        }
        Panel.Plugin -> PluginPane(state, Modifier.fillMaxSize())
        Panel.Settings -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            SettingsPanel(
                theme = state.theme,
                tps = state.tps,
                fileName = state.fileName,
                onTheme = state::chooseTheme,
                onTps = state::updateTps,
                onOpenClassic = onOpenClassic,
            )
        }
    }
}

@Composable
private fun ScriptPane(state: AppState, modifier: Modifier) {
    val colors = LocalMCSim.current
    Column(modifier.background(colors.editor.background)) {
        SectionTitle(
            "脚本 (.mcsim)",
            trailing = {
                if (state.diagnostics.isNotEmpty()) {
                    Text("${state.diagnostics.size}", color = colors.bad, fontSize = 10.sp)
                }
            },
        )
        ScriptEditor(
            text = state.text,
            onTextChange = state::edit,
            modifier = Modifier.weight(1f).fillMaxWidth(),
        )
        if (state.diagnostics.isNotEmpty()) {
            Divider()
            Column(Modifier.fillMaxWidth().height(88.dp).verticalScroll(rememberScrollState()).padding(vertical = 4.dp)) {
                state.diagnostics.take(40).forEach { d ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 1.dp)) {
                        Text(
                            "第 ${d.line} 行",
                            color = colors.bad,
                            fontFamily = colors.mono,
                            fontSize = 11.sp,
                            modifier = Modifier.width(64.dp),
                        )
                        Text(
                            d.message,
                            color = colors.editor.text,
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusBar(state: AppState) {
    val colors = LocalMCSim.current
    Row(
        Modifier.fillMaxWidth().height(26.dp).background(colors.panel).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Dot(if (state.loaded) colors.ok else colors.bad)
        Spacer(Modifier.width(6.dp))
        Text(
            "第 ${state.tick} 刻 · ${state.world.clock} · ${state.world.entities.size} 实体 / ${state.world.blocks.size} 方块",
            color = colors.editor.gutterText,
            fontSize = 10.sp,
        )
        Spacer(Modifier.weight(1f))
        Text(
            state.status,
            color = colors.editor.gutterText,
            fontSize = 10.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            fontWeight = FontWeight.Normal,
        )
    }
}
