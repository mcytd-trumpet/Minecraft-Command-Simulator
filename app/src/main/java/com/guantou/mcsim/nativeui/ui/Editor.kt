package com.guantou.mcsim.nativeui.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/*
 * 脚本高亮。规则与页面里的 CodeMirror 主题对齐：注释、字符串、指令、关键字、数字、选择器。
 * 逐行扫描、按起点排序、重叠的样式直接跳过——脚本是命令行文本，重叠极少，不值得做区间树。
 */

private val KEYWORDS = Regex(
    """\b(chain|break|fill|block|ent|item|world|region|function|test|cb|at|as|run|since|if|unless|type|pos|name|from|to|tags|rotation|facing)\b""",
)
private val NUMBERS = Regex("""(?<![\w.])-?\d+(?:\.\d+)?""")
private val SELECTORS = Regex("""@[a-z](?:\[[^\]]*\])?""")
private val DIRECTIVE = Regex("""^\s*/\S+""")
private val STRINGS = Regex("""'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"""")

private class ScriptHighlight(private val c: EditorColors) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val out = buildAnnotatedString {
            var start = 0
            while (true) {
                val nl = text.indexOf('\n', start)
                val end = if (nl < 0) text.length else nl
                highlightLine(text.substring(start, end))
                if (nl < 0) break
                append('\n')
                start = nl + 1
            }
        }
        return TransformedText(out, OffsetMapping.Identity)
    }

    private fun AnnotatedString.Builder.highlightLine(line: String) {
        val hash = commentStart(line)
        val body = if (hash >= 0) line.substring(0, hash) else line

        data class Span(val from: Int, val to: Int, val style: SpanStyle)
        val spans = ArrayList<Span>(8)
        fun add(m: MatchResult, style: SpanStyle) = spans.add(Span(m.range.first, m.range.last + 1, style))

        DIRECTIVE.find(body)?.let { add(it, SpanStyle(color = c.command, fontWeight = FontWeight.Medium)) }
        SELECTORS.findAll(body).forEach { add(it, SpanStyle(color = c.selector)) }
        KEYWORDS.findAll(body).forEach { add(it, SpanStyle(color = c.keyword)) }
        NUMBERS.findAll(body).forEach { add(it, SpanStyle(color = c.number)) }
        STRINGS.findAll(body).forEach { add(it, SpanStyle(color = c.string)) }

        var cursor = 0
        for (span in spans.sortedBy { it.from }) {
            if (span.from < cursor || span.to > body.length) continue
            if (span.from > cursor) append(body.substring(cursor, span.from))
            pushStyle(span.style)
            append(body.substring(span.from, span.to))
            pop()
            cursor = span.to
        }
        if (cursor < body.length) append(body.substring(cursor))
        if (hash >= 0) {
            pushStyle(SpanStyle(color = c.comment))
            append(line.substring(hash))
            pop()
        }
    }
}

/** `#` 开始注释，但引号里的 `#` 不算。 */
private fun commentStart(line: String): Int {
    var quote: Char? = null
    for (i in line.indices) {
        val ch = line[i]
        when {
            quote != null -> if (ch == quote) quote = null
            ch == '\'' || ch == '"' -> quote = ch
            ch == '#' -> return i
        }
    }
    return -1
}

/**
 * 编辑器：行号 + 高亮 + 纯文本输入。
 *
 * 整块放进一个 verticalScroll，行号列和正文共用同一个滚动，不需要额外做行高对齐；
 * 代价是光标移出屏幕时不会自动跟随，由用户滚动。
 */
@Composable
fun ScriptEditor(
    text: String,
    onTextChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    readOnly: Boolean = false,
) {
    val colors = LocalMCSim.current
    val editor = colors.editor
    val vScroll = rememberScrollState()
    val hScroll = rememberScrollState()
    val lines = remember(text) { text.count { it == '\n' } + 1 }
    val transform = remember(editor) { ScriptHighlight(editor) }
    val style = TextStyle(color = editor.text, fontFamily = colors.mono, fontSize = 13.sp, lineHeight = 20.sp)
    val gutterWidth = (30 + lines.toString().length * 7).dp

    val numbers = remember(lines) { (1..lines).joinToString("\n") }

    Box(modifier.background(editor.background).clipToBounds()) {
        Column(Modifier.fillMaxSize().verticalScroll(vScroll)) {
            // 手机屏幕上横向拖动看长行很难受：正文按宽度软换行，行号列单独叠在左侧，
            // 跟着 vScroll 平移。折行时行号只按逻辑行算（一个逻辑行可能占多行）。
            BasicTextField(
                value = text,
                onValueChange = onTextChange,
                readOnly = readOnly,
                textStyle = style,
                cursorBrush = SolidColor(editor.caret),
                visualTransformation = transform,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = gutterWidth + 6.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
            )
        }
        Text(
            text = numbers,
            color = editor.gutterText,
            fontFamily = colors.mono,
            fontSize = 12.sp,
            lineHeight = 20.sp,
            textAlign = TextAlign.End,
            modifier = Modifier
                .width(gutterWidth)
                .offset { IntOffset(0, -vScroll.value) }
                .background(editor.gutter)
                .padding(end = 6.dp, top = 8.dp),
        )
    }
}
