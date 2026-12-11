package com.guantou.mcsim.nativeui.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.guantou.mcsim.nativeui.model.BlockRow
import com.guantou.mcsim.nativeui.model.EntityRow
import com.guantou.mcsim.nativeui.model.LogLine
import com.guantou.mcsim.nativeui.model.UiTheme
import com.guantou.mcsim.nativeui.model.WorldView

/* ------------------------------------------------------------------ 小控件 */

@Composable
fun ToolButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    active: Boolean = false,
) {
    val colors = LocalMCSim.current
    val bg = when {
        active -> colors.accent
        else -> colors.panelAlt
    }
    val fg = when {
        !enabled -> colors.editor.gutterText
        active -> colors.accentText
        else -> colors.editor.text
    }
    Box(
        modifier
            .height(26.dp)
            .background(bg, RoundedCornerShape(5.dp))
            .border(1.dp, colors.divider, RoundedCornerShape(5.dp))
            .clickable(enabled = enabled) { onClick() }
            .padding(horizontal = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = fg, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: @Composable (() -> Unit)? = null) {
    val colors = LocalMCSim.current
    Row(
        modifier.fillMaxWidth().background(colors.panel).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text.uppercase(), color = colors.editor.gutterText, fontSize = 10.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp)
        Spacer(Modifier.weight(1f))
        trailing?.invoke()
    }
}

/* ------------------------------------------------------------------ 日志 */

@Composable
fun LogPanel(logs: List<LogLine>, modifier: Modifier = Modifier) {
    val colors = LocalMCSim.current
    val listState = rememberLazyListState()
    LaunchedEffect(logs.size) {
        if (logs.isNotEmpty()) listState.animateScrollToItem(logs.size - 1)
    }
    Box(modifier.background(colors.editor.background)) {
        if (logs.isEmpty()) {
            Text(
                "还没有运行过任何内容。",
                color = colors.editor.gutterText,
                fontSize = 12.sp,
                modifier = Modifier.padding(12.dp),
            )
        } else {
            LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
                itemsIndexed(logs) { _, line ->
                    Text(
                        text = line.text,
                        color = colorFor(line.kind, colors),
                        fontFamily = colors.mono,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 1.dp),
                    )
                }
            }
        }
    }
}

private fun colorFor(kind: String, colors: MCSimColors) = when (kind) {
    "chat" -> colors.editor.text
    "screen" -> colors.editor.keyword
    "effect" -> colors.editor.selector
    "trace" -> colors.warn
    "change" -> colors.editor.number
    else -> colors.editor.text
}

/* ------------------------------------------------------------------ 世界 */

private enum class WorldTab(val label: String) { Entities("实体"), Blocks("方块"), Scores("记分"), Rules("规则") }

@Composable
fun WorldPanel(
    world: WorldView,
    selected: EntityRow?,
    onSelect: (EntityRow?) -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalMCSim.current
    var tab by remember { mutableStateOf(WorldTab.Entities) }
    Column(modifier.background(colors.editor.background)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            WorldTab.values().forEach { t ->
                ToolButton(t.label, { tab = t }, active = tab == t)
            }
        }
        Text(
            text = "时间 ${world.clock}（第 ${world.tick} 刻 第 ${world.day} 天）${world.weatherText} · 难度 ${world.difficulty}",
            color = colors.editor.gutterText,
            fontSize = 11.sp,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        when (tab) {
            WorldTab.Entities -> EntityList(world.entities, selected, onSelect, Modifier.weight(1f))
            WorldTab.Blocks -> BlockList(world.blocks, world.blocksTruncated, Modifier.weight(1f))
            WorldTab.Scores -> ScoreList(world, Modifier.weight(1f))
            WorldTab.Rules -> RuleList(world, Modifier.weight(1f))
        }
    }
}

@Composable
private fun EntityList(entities: List<EntityRow>, selected: EntityRow?, onSelect: (EntityRow?) -> Unit, modifier: Modifier) {
    val colors = LocalMCSim.current
    Column(modifier.fillMaxSize()) {
        if (entities.isEmpty()) {
            Text("世界中没有实体。", color = colors.editor.gutterText, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
        } else {
            LazyColumn(Modifier.fillMaxSize()) {
                items(entities) { e ->
                    val isSel = selected?.id == e.id
                    Row(
                        Modifier.fillMaxWidth()
                            .background(if (isSel) colors.panelAlt else colors.editor.background)
                            .clickable { onSelect(if (isSel) null else e) }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(e.label, color = colors.editor.text, fontFamily = colors.mono, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${e.type.substringAfterLast(':')} · (${fmt(e.x)}, ${fmt(e.y)}, ${fmt(e.z)})",
                                color = colors.editor.gutterText, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Text("${e.health.format0()}/${e.maxHealth.format0()}", color = colors.editor.number, fontSize = 11.sp, fontFamily = colors.mono)
                    }
                }
            }
        }
    }
}

@Composable
private fun BlockList(blocks: List<BlockRow>, truncated: Boolean, modifier: Modifier) {
    val colors = LocalMCSim.current
    Column(modifier.fillMaxSize()) {
        if (blocks.isEmpty()) {
            Text("世界里还没有方块。", color = colors.editor.gutterText, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
        } else {
            if (truncated) {
                Text("只显示前 ${blocks.size} 个方块。", color = colors.warn, fontSize = 10.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp))
            }
            LazyColumn(Modifier.fillMaxSize()) {
                items(blocks) { b ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 3.dp)) {
                        Text(
                            b.id.substringAfterLast(':'),
                            color = colors.editor.selector,
                            fontFamily = colors.mono,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            "${b.x.toInt()} ${b.y.toInt()} ${b.z.toInt()}",
                            color = colors.editor.gutterText,
                            fontFamily = colors.mono,
                            fontSize = 11.sp,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ScoreList(world: WorldView, modifier: Modifier) {
    val colors = LocalMCSim.current
    if (world.scores.isEmpty()) {
        Text("还没有记分板。", color = colors.editor.gutterText, fontSize = 12.sp, modifier = modifier.padding(10.dp))
        return
    }
    LazyColumn(modifier.fillMaxSize()) {
        world.scores.forEach { (objective, holders) ->
            item {
                Text(
                    objective,
                    color = colors.editor.keyword,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
            items(holders) { (holder, score) ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 2.dp)) {
                    Text(holder, color = colors.editor.text, fontFamily = colors.mono, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    Text(score.toString(), color = colors.editor.number, fontFamily = colors.mono, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun RuleList(world: WorldView, modifier: Modifier) {
    val colors = LocalMCSim.current
    LazyColumn(modifier.fillMaxSize()) {
        items(world.gamerules) { (k, v) ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 3.dp)) {
                Text(k, color = colors.editor.text, fontFamily = colors.mono, fontSize = 12.sp, modifier = Modifier.weight(1f))
                Text(v, color = colors.editor.number, fontFamily = colors.mono, fontSize = 12.sp)
            }
        }
    }
}

/** 检查器：选中实体后的详情，对应页面右下的 Inspector。 */
@Composable
fun InspectorPanel(entity: EntityRow?, modifier: Modifier = Modifier) {
    val colors = LocalMCSim.current
    Column(modifier.background(colors.editor.background).verticalScroll(rememberScrollState()).padding(10.dp)) {
        Text("检查器", color = colors.editor.gutterText, fontSize = 10.sp, letterSpacing = 0.8.sp)
        if (entity == null) {
            Text("点一个实体查看详情。", color = colors.editor.gutterText, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            return
        }
        Text(entity.label, color = colors.editor.text, fontFamily = colors.mono, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp))
        KeyValue("类型", entity.type)
        KeyValue("位置", "${fmt(entity.x)}, ${fmt(entity.y)}, ${fmt(entity.z)}")
        KeyValue("朝向", fmt(entity.rotYaw))
        KeyValue("生命", "${entity.health.format0()} / ${entity.maxHealth.format0()}")
        KeyValue("模式", entity.gamemode.ifEmpty { "-" })
        KeyValue("标签", entity.tags.joinToString(", ").ifEmpty { "-" })
    }
}

@Composable
private fun KeyValue(key: String, value: String) {
    val colors = LocalMCSim.current
    Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Text(key, color = colors.editor.gutterText, fontSize = 11.sp, modifier = Modifier.width(48.dp))
        Text(value, color = colors.editor.text, fontFamily = colors.mono, fontSize = 11.sp)
    }
}

/* ------------------------------------------------------------------ 控制台 */

@Composable
fun ConsolePanel(
    logs: List<LogLine>,
    onSend: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalMCSim.current
    var input by remember { mutableStateOf("") }
    Column(modifier.background(colors.editor.background)) {
        val recent = logs.takeLast(200)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
            items(recent) { line ->
                Text(
                    line.text,
                    color = colorFor(line.kind, colors),
                    fontFamily = colors.mono,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.weight(1f)
                    .height(38.dp)
                    .background(colors.panelAlt, RoundedCornerShape(6.dp))
                    .border(1.dp, colors.divider, RoundedCornerShape(6.dp))
                    .padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (input.isEmpty()) {
                    Text("/指令 或 聊天消息", color = colors.editor.gutterText, fontSize = 12.sp, fontFamily = colors.mono)
                }
                BasicTextField(
                    value = input,
                    onValueChange = { input = it },
                    textStyle = LocalTextStyle.current.copy(color = colors.editor.text, fontFamily = colors.mono, fontSize = 12.sp),
                    cursorBrush = SolidColor(colors.editor.caret),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Spacer(Modifier.width(6.dp))
            ToolButton("发送", {
                if (input.isNotBlank()) {
                    onSend(input)
                    input = ""
                }
            })
        }
    }
}

private fun Double.format0(): String {
    val r = Math.round(this * 10.0) / 10.0
    return if (r == Math.floor(r)) r.toInt().toString() else r.toString()
}

private fun fmt(v: Double): String = v.format0()

/* ------------------------------------------------------------------ 设置 */

@Composable
fun SettingsPanel(
    theme: UiTheme,
    tps: Int,
    fileName: String,
    onTheme: (UiTheme) -> Unit,
    onTps: (Int) -> Unit,
    onOpenClassic: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalMCSim.current
    Column(modifier.background(colors.editor.background).padding(12.dp)) {
        Text("界面风格", color = colors.editor.gutterText, fontSize = 11.sp)
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            UiTheme.values().forEach { t -> ToolButton(t.label, { onTheme(t) }, active = theme == t) }
        }
        Spacer(Modifier.height(12.dp))
        Text("播放速度（刻/秒）", color = colors.editor.gutterText, fontSize = 11.sp)
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(5, 10, 20, 50, 100).forEach { v -> ToolButton(v.toString(), { onTps(v) }, active = tps == v) }
        }
        Spacer(Modifier.height(12.dp))
        Text("界面实现", color = colors.editor.gutterText, fontSize = 11.sp)
        Text(
            "当前是原生 Compose 界面（不依赖系统 WebView）。经典 WebView 界面仍保留，可随时切回。",
            color = colors.editor.text, fontSize = 12.sp, modifier = Modifier.padding(vertical = 6.dp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ToolButton("切到经典 WebView 界面", onOpenClassic)
        }
        Spacer(Modifier.height(16.dp))
        Text("当前文件：$fileName", color = colors.editor.gutterText, fontSize = 11.sp)
        Spacer(Modifier.height(16.dp))
        Text(
            "引擎：QuickJS 内跑同一个 engine.js（解析 / 指令 / 世界 / 时钟 / 导出）。" +
                "编辑器、世界、日志、控制台、单步、播放、导出都在原生侧完成。",
            color = colors.editor.gutterText, fontSize = 11.sp,
        )
    }
}

@Composable
fun EmptyHint(text: String, modifier: Modifier = Modifier) {
    val colors = LocalMCSim.current
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(text, color = colors.editor.gutterText, fontSize = 12.sp)
    }
}

@Composable
fun Divider(modifier: Modifier = Modifier) {
    val colors = LocalMCSim.current
    Box(modifier.fillMaxWidth().height(1.dp).background(colors.divider))
}

@Composable
fun VDivider() {
    val colors = LocalMCSim.current
    Box(Modifier.width(1.dp).fillMaxSize().background(colors.divider))
}

@Composable
fun Dot(color: androidx.compose.ui.graphics.Color) {
    Box(Modifier.size(6.dp).background(color, RoundedCornerShape(3.dp)))
}
