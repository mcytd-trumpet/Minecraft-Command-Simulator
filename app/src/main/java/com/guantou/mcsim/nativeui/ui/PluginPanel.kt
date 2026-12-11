package com.guantou.mcsim.nativeui.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.guantou.mcsim.nativeui.model.AppState
import com.guantou.mcsim.nativeui.model.PluginAction
import com.guantou.mcsim.nativeui.model.PluginBlock
import com.guantou.mcsim.nativeui.model.PluginField
import com.guantou.mcsim.nativeui.model.PluginItem
import com.guantou.mcsim.nativeui.model.PluginLabel
import com.guantou.mcsim.nativeui.model.PluginPoly
import com.guantou.mcsim.nativeui.model.PluginSeg
import org.json.JSONObject

/**
 * 插件面板的通用渲染器：引擎给出 block 列表（表单、按钮、表格、列表、散点、3D 场景），
 * 这里负责画出来并把用户操作发回去。面板的业务逻辑一行都不在这边。
 */
@Composable
fun PluginPane(state: AppState, modifier: Modifier = Modifier) {
    val colors = LocalMCSim.current
    Column(modifier.background(colors.editor.background)) {
        Row(
            Modifier.fillMaxWidth().background(colors.panel).padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                state.pluginTitle.ifEmpty { "插件" },
                color = colors.editor.text,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (state.pluginBusy) {
                Text("计算中…", color = colors.warn, fontSize = 10.sp)
                Spacer(Modifier.width(6.dp))
            }
            ToolButton("刷新", { state.pluginAct("refresh") })
            Spacer(Modifier.width(5.dp))
            ToolButton("关闭", { state.closePlugin() })
        }
        val scroll = rememberScrollState()
        var lastMax by remember { mutableIntStateOf(0) }
        // 内容长高了就跟着滑到底——AI 回答是流式的，不跟着就永远看不到正在写的段落；
        // 用户自己往上翻过（离底部超过一屏里的一小段）就别抢滚动。首次布局不动，从顶部看起。
        LaunchedEffect(scroll.maxValue) {
            if (lastMax > 0 && scroll.maxValue > lastMax && scroll.value >= lastMax - 48) scroll.scrollTo(scroll.maxValue)
            lastMax = scroll.maxValue
        }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(8.dp)) {
            state.pluginBlocks.forEach { block ->
                BlockView(
                    block = block,
                    form = state.pluginForm,
                    onInput = state::pluginInput,
                    onAct = { key, data -> state.pluginAct(key, data) },
                )
                Spacer(Modifier.height(5.dp))
            }
            if (state.pluginBlocks.isEmpty() && !state.pluginBusy) {
                Text("这个面板还没有内容。", color = colors.editor.gutterText, fontSize = 12.sp)
            }
            Spacer(Modifier.height(24.dp))
        }
        // 底部固定区：对话框的输入框留在这里，内容再长也不用往下翻。
        if (state.pluginFixed.isNotEmpty()) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(colors.panel)
                    .border(width = 1.dp, color = colors.divider)
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            ) {
                state.pluginFixed.forEach { block ->
                    BlockView(
                        block = block,
                        form = state.pluginForm,
                        onInput = state::pluginInput,
                        onAct = { key, data -> state.pluginAct(key, data) },
                    )
                }
            }
        }
    }
}

@Composable
private fun BlockView(
    block: PluginBlock,
    form: Map<String, String>,
    onInput: (String, String) -> Unit,
    onAct: (String, JSONObject?) -> Unit,
) {
    val colors = LocalMCSim.current
    when (block) {
        is PluginBlock.Section -> Text(
            block.title.uppercase(),
            color = colors.editor.gutterText,
            fontSize = 10.sp,
            letterSpacing = 0.8.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 2.dp),
        )
        is PluginBlock.Form -> FormBlock(block.fields, form, onInput)
        is PluginBlock.Actions -> ActionBlock(block.items, onAct)
        is PluginBlock.Note -> NoteBlock(block.tone, block.text)
        is PluginBlock.TextBlock -> TextBlockView(block)
        is PluginBlock.Table -> TableBlock(block.head, block.rows)
        is PluginBlock.ListBlock -> ListBlock(block.items, onAct)
        is PluginBlock.Plot -> PlotBlock(block)
        is PluginBlock.Scene -> SceneBlock(block, onAct)
    }
}

/* ------------------------------------------------------------------ 表单 */

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FormBlock(fields: List<PluginField>, form: Map<String, String>, onInput: (String, String) -> Unit) {
    // 同一个 group 的连续字段（三元坐标）合成一行，标签只在第一个字段上。
    val chunks = remember(fields) {
        val out = mutableListOf<List<PluginField>>()
        var i = 0
        while (i < fields.size) {
            val g = fields[i].group
            if (g == null) {
                out += listOf(fields[i])
                i++
            } else {
                val run = mutableListOf(fields[i])
                var j = i + 1
                while (j < fields.size && fields[j].group == g) {
                    run += fields[j]
                    j++
                }
                out += run
                i = j
            }
        }
        out
    }
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        chunks.forEach { chunk ->
            if (chunk.size == 1) {
                FieldCell(chunk[0], form, onInput)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.Bottom) {
                    chunk.forEach { FieldCell(it, form, onInput) }
                }
            }
        }
    }
}

@Composable
private fun FieldCell(field: PluginField, form: Map<String, String>, onInput: (String, String) -> Unit) {
    val value = form[field.key] ?: field.value
    when (field.kind) {
        "check" -> CheckField(field, value == "1" || value == "true") { onInput(field.key, if (it) "1" else "0") }
        "select" -> SelectField(field, value, onInput)
        else -> InputField(field, value, onInput)
    }
}

@Composable
private fun InputField(field: PluginField, value: String, onInput: (String, String) -> Unit) {
    val colors = LocalMCSim.current
    val numeric = field.kind == "num"
    val multiline = field.rows > 1
    // 密钥格子只回显圆点：面板里滚过去被人看见就白设了。
    val secret = field.kind == "secret"
    Column {
        if (field.label.isNotEmpty()) {
            Text(field.label, color = colors.editor.gutterText, fontSize = 9.sp, maxLines = 1)
        }
        Box(
            Modifier
                .width(if (numeric) 62.dp else if (multiline || field.wide) 272.dp else 150.dp)
                .height(if (multiline) (field.rows * 18 + 12).dp else 29.dp)
                .background(colors.panelAlt, RoundedCornerShape(5.dp))
                .border(1.dp, colors.divider, RoundedCornerShape(5.dp))
                .padding(horizontal = 7.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (value.isEmpty()) {
                Text(if (numeric) "0" else "…", color = colors.editor.gutterText, fontSize = 11.sp, fontFamily = colors.mono)
            }
            BasicTextField(
                value = value,
                onValueChange = { onInput(field.key, it) },
                textStyle = LocalTextStyle.current.copy(color = colors.editor.text, fontFamily = colors.mono, fontSize = 12.sp),
                cursorBrush = SolidColor(colors.editor.caret),
                singleLine = !multiline,
                visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(keyboardType = if (numeric) KeyboardType.Number else KeyboardType.Text),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun CheckField(field: PluginField, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = LocalMCSim.current
    Row(
        Modifier
            .height(29.dp)
            .background(if (checked) colors.panelAlt else Color.Transparent, RoundedCornerShape(5.dp))
            .clickable { onChange(!checked) }
            .padding(horizontal = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(15.dp)
                .background(if (checked) colors.accent else Color.Transparent, RoundedCornerShape(3.dp))
                .border(1.dp, if (checked) colors.accent else colors.divider, RoundedCornerShape(3.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) Text("✓", color = colors.accentText, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.width(5.dp))
        Text(field.label, color = colors.editor.text, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
private fun SelectField(field: PluginField, value: String, onInput: (String, String) -> Unit) {
    val colors = LocalMCSim.current
    var open by remember { mutableStateOf(false) }
    val current = field.options.firstOrNull { it.first == value }?.second ?: value.ifEmpty { "—" }
    Column {
        if (field.label.isNotEmpty()) {
            Text(field.label, color = colors.editor.gutterText, fontSize = 9.sp, maxLines = 1)
        }
        Box {
            Box(
                Modifier
                    .height(29.dp)
                    .background(colors.panelAlt, RoundedCornerShape(5.dp))
                    .border(1.dp, colors.divider, RoundedCornerShape(5.dp))
                    .clickable { open = true }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text("$current ▾", color = colors.editor.text, fontSize = 11.sp, maxLines = 1)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                field.options.forEach { (v, label) ->
                    DropdownMenuItem(
                        text = { Text(label, fontSize = 12.sp) },
                        onClick = {
                            onInput(field.key, v)
                            open = false
                        },
                    )
                }
            }
        }
    }
}

/* ------------------------------------------------------------------ 按钮 / 说明 */

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActionBlock(items: List<PluginAction>, onAct: (String, JSONObject?) -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        items.forEach { a ->
            ToolButton(a.label, { onAct(a.key, null) }, enabled = a.enabled, active = a.active || a.primary)
        }
    }
}

@Composable
private fun NoteBlock(tone: String, text: String) {
    val colors = LocalMCSim.current
    val color = when (tone) {
        "ok" -> colors.ok
        "warn" -> colors.warn
        "bad" -> colors.bad
        else -> colors.editor.gutterText
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 1.dp)) {
        Box(Modifier.width(2.dp).height(14.dp).background(color, RoundedCornerShape(1.dp)))
        Spacer(Modifier.width(6.dp))
        Text(text, color = color, fontSize = 11.sp, lineHeight = 15.sp)
    }
}

@Composable
private fun TextBlockView(block: PluginBlock.TextBlock) {
    val colors = LocalMCSim.current
    Column(Modifier.fillMaxWidth()) {
        val title = block.title
        if (title != null) Text(title, color = colors.editor.gutterText, fontSize = 10.sp, modifier = Modifier.padding(bottom = 2.dp))
        // 对话正文要软换行、不用等宽；命令和代码反过来：等宽、横向滚动、不折行。
        val text: @Composable () -> Unit = {
            Text(
                block.value,
                color = colors.editor.text,
                fontFamily = if (block.mono) colors.mono else null,
                fontSize = 11.sp,
                lineHeight = 16.sp,
                softWrap = block.wrap,
            )
        }
        Box(
            Modifier
                .fillMaxWidth()
                .background(colors.panelAlt, RoundedCornerShape(5.dp))
                .border(1.dp, colors.divider, RoundedCornerShape(5.dp))
                .then(if (block.wrap) Modifier else Modifier.horizontalScroll(rememberScrollState()))
                .padding(6.dp),
        ) { text() }
    }
}

/* ------------------------------------------------------------------ 表格 / 列表 */

@Composable
private fun TableBlock(head: List<String>, rows: List<List<String>>) {
    val colors = LocalMCSim.current
    Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        Row(Modifier.background(colors.panel).padding(vertical = 3.dp)) {
            head.forEachIndexed { i, h -> Cell(h, colors.editor.gutterText, i == 0, bold = true) }
        }
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                row.forEachIndexed { i, c -> Cell(c, if (i == 0) colors.editor.gutterText else colors.editor.text, i == 0) }
            }
        }
    }
}

@Composable
private fun Cell(text: String, color: Color, narrow: Boolean, bold: Boolean = false) {
    Text(
        text,
        color = color,
        fontFamily = LocalMCSim.current.mono,
        fontSize = 10.sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        fontWeight = if (bold) FontWeight.Medium else FontWeight.Normal,
        modifier = Modifier.width(if (narrow) 40.dp else 88.dp).padding(end = 6.dp),
    )
}

@Composable
private fun ListBlock(items: List<PluginItem>, onAct: (String, JSONObject?) -> Unit) {
    val colors = LocalMCSim.current
    Column(Modifier.fillMaxWidth()) {
        items.forEach { item ->
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 1.dp)
                    .background(colors.panelAlt.copy(alpha = 0.35f), RoundedCornerShape(4.dp))
                    .clickable(enabled = item.action != null) { item.action?.let { onAct(it, null) } }
                    .padding(horizontal = 7.dp, vertical = 4.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val markColor = when (item.mark) {
                        "ok" -> colors.ok
                        "bad" -> colors.bad
                        else -> colors.editor.gutterText
                    }
                    Text(
                        when (item.mark) {
                            "ok" -> "✓"
                            "bad" -> "✗"
                            else -> "·"
                        },
                        color = markColor,
                        fontSize = 12.sp,
                        modifier = Modifier.width(16.dp),
                    )
                    Text(
                        item.title,
                        color = colors.editor.text,
                        fontFamily = colors.mono,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    item.subtitle?.let {
                        Text(it, color = colors.editor.gutterText, fontSize = 10.sp, maxLines = 1)
                    }
                }
                item.lines.forEach { line ->
                    Text(line, color = colors.bad, fontSize = 10.sp, lineHeight = 14.sp, modifier = Modifier.padding(start = 16.dp, top = 2.dp))
                }
            }
        }
    }
}

/* ------------------------------------------------------------------ 散点图 */

@Composable
private fun PlotBlock(block: PluginBlock.Plot) {
    val colors = LocalMCSim.current
    Column {
        block.title?.let { Text(it, color = colors.editor.gutterText, fontSize = 10.sp) }
        Box(
            Modifier
                .width(150.dp)
                .height(150.dp)
                .background(colors.panelAlt, RoundedCornerShape(5.dp))
                .border(1.dp, colors.divider, RoundedCornerShape(5.dp)),
        ) {
            Canvas(Modifier.fillMaxSize().padding(6.dp)) {
                drawLine(colors.divider, Offset(0f, size.height), Offset(size.width, size.height), 1f)
                drawLine(colors.divider, Offset(0f, 0f), Offset(0f, size.height), 1f)
                block.points.forEach { p ->
                    val x = p.getOrElse(0) { 0f } * size.width
                    val y = p.getOrElse(1) { 0f } * size.height
                    drawCircle(colors.editor.selector, radius = if (block.points.size > 1200) 1.2f else 2.2f, center = Offset(x, y))
                }
            }
        }
    }
}

/* ------------------------------------------------------------------ 3D 场景 */

@Composable
private fun SceneBlock(block: PluginBlock.Scene, onAct: (String, JSONObject?) -> Unit) {
    val colors = LocalMCSim.current
    // 同色的面片合成一条 Path：命令方块只有三种颜色，几百个方块也只 drawPath 几次。
    val groups = remember(block) { block.polys.groupBy { it.fill } }
    val outlined = remember(block) { block.polys.filter { it.stroke != null } }
    val paint = remember { android.graphics.Paint().apply { isAntiAlias = true; textSize = 30f; typeface = android.graphics.Typeface.MONOSPACE } }
    var lastOrbit by remember(block) { mutableLongStateOf(0L) }

    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio(1f / block.aspect.coerceAtLeast(0.2f))
            .background(Color(0xFF141414), RoundedCornerShape(5.dp))
            .border(1.dp, colors.divider, RoundedCornerShape(5.dp))
            .pointerInput(block) {
                detectTransformGestures { _, pan, zoom, _ ->
                    if (kotlin.math.abs(zoom - 1f) > 0.02f) {
                        onAct("zoom", JSONObject().put("zoom", (zoom - 1f).toDouble()))
                    } else if (pan.x != 0f || pan.y != 0f) {
                        val now = System.currentTimeMillis()
                        if (now - lastOrbit < 70) return@detectTransformGestures
                        lastOrbit = now
                        onAct("orbit", JSONObject().put("dx", pan.x.toDouble()).put("dy", pan.y.toDouble()))
                    }
                }
            }
            .pointerInput(block) {
                detectTapGestures { offset ->
                    if (size.width > 0 && size.height > 0) {
                        onAct("pick", JSONObject().put("x", offset.x.toDouble() / size.width).put("y", offset.y.toDouble() / size.height))
                    }
                }
            },
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            groups.forEach { (fill, polys) ->
                val path = Path()
                for (p in polys) {
                    p.pts.forEachIndexed { i, pt ->
                        val x = pt.getOrElse(0) { 0f } * w
                        val y = pt.getOrElse(1) { 0f } * h
                        if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                    }
                    path.close()
                }
                drawPath(path, Color(fill))
            }
            outlined.forEach { p ->
                val path = Path()
                p.pts.forEachIndexed { i, pt ->
                    val x = pt.getOrElse(0) { 0f } * w
                    val y = pt.getOrElse(1) { 0f } * h
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                path.close()
                drawPath(path, Color(p.stroke ?: 0xFFFFFFFF.toInt()), style = Stroke(width = 2.2f))
            }
            block.segs.forEach { s ->
                drawLine(
                    Color(s.color),
                    Offset(s.x1 * w, s.y1 * h),
                    Offset(s.x2 * w, s.y2 * h),
                    strokeWidth = s.width,
                )
            }
            block.dots.forEach { d ->
                drawCircle(Color(d.color), radius = (d.r * w).coerceAtLeast(0.8f), center = Offset(d.x * w, d.y * h))
            }
            block.labels.forEach { label ->
                drawIntoCanvas { canvas ->
                    paint.color = label.color ?: 0xFFFFFFFF.toInt()
                    canvas.nativeCanvas.drawText(label.text, label.x * w, label.y * h - 6f, paint)
                }
            }
        }
    }
}
