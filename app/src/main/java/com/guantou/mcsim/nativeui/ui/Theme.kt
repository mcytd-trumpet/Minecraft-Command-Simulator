package com.guantou.mcsim.nativeui.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import com.guantou.mcsim.nativeui.model.UiTheme

/**
 * 四套配色。页面原本是「深色 + 等宽」，原生壳默认沿用；另外给出浅色、Shizuku 风格（深蓝紫底、
 * 青紫强调）和高对比三套，设置里可随时切换——这就是「支持切换更多 UI」那部分。
 */
data class EditorColors(
    val background: Color,
    val gutter: Color,
    val gutterText: Color,
    val text: Color,
    val comment: Color,
    val string: Color,
    val command: Color,
    val keyword: Color,
    val number: Color,
    val selector: Color,
    val error: Color,
    val caret: Color,
    val selection: Color,
)

data class MCSimColors(
    val editor: EditorColors,
    val panel: Color,
    val panelAlt: Color,
    val divider: Color,
    val accent: Color,
    val accentText: Color,
    val ok: Color,
    val warn: Color,
    val bad: Color,
    val mono: FontFamily,
)

val LocalMCSim = staticCompositionLocalOf {
    MCSimColors(
        editor = EditorColors(
            background = Color(0xFF1E1E1E), gutter = Color(0xFF252526), gutterText = Color(0xFF858585),
            text = Color(0xFFD4D4D4), comment = Color(0xFF6A9955), string = Color(0xFFCE9178),
            command = Color(0xFFDCDCAA), keyword = Color(0xFF569CD6), number = Color(0xFFB5CEA8),
            selector = Color(0xFF4EC9B0), error = Color(0xFFF48771), caret = Color(0xFFAEAFAD),
            selection = Color(0x553A6EA5),
        ),
        panel = Color(0xFF252526), panelAlt = Color(0xFF2D2D30), divider = Color(0xFF3C3C3C),
        accent = Color(0xFF0E639C), accentText = Color.White, ok = Color(0xFF6A9955),
        warn = Color(0xFFD7BA7D), bad = Color(0xFFF48771), mono = FontFamily.Monospace,
    )
}

private val darkScheme = darkColorScheme(
    primary = Color(0xFF4FC1FF),
    onPrimary = Color(0xFF00212E),
    primaryContainer = Color(0xFF0E639C),
    onPrimaryContainer = Color.White,
    secondary = Color(0xFF4EC9B0),
    background = Color(0xFF1E1E1E),
    onBackground = Color(0xFFD4D4D4),
    surface = Color(0xFF252526),
    onSurface = Color(0xFFD4D4D4),
    surfaceVariant = Color(0xFF2D2D30),
    onSurfaceVariant = Color(0xFFB0B0B0),
    outline = Color(0xFF3C3C3C),
    error = Color(0xFFF48771),
)

private val lightScheme = lightColorScheme(
    primary = Color(0xFF0067A3),
    onPrimary = Color.White,
    secondary = Color(0xFF00796B),
    background = Color(0xFFF6F6F6),
    onBackground = Color(0xFF1F1F1F),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1F1F1F),
    surfaceVariant = Color(0xFFEDEDED),
    onSurfaceVariant = Color(0xFF444444),
    outline = Color(0xFFC9C9C9),
)

private val shizukuScheme = darkColorScheme(
    primary = Color(0xFF9C7BFF),
    onPrimary = Color(0xFF14002E),
    primaryContainer = Color(0xFF3A2A6B),
    onPrimaryContainer = Color(0xFFE9E0FF),
    secondary = Color(0xFF5BE7D2),
    tertiary = Color(0xFFFFB4D2),
    background = Color(0xFF10101A),
    onBackground = Color(0xFFE6E3F1),
    surface = Color(0xFF17172A),
    onSurface = Color(0xFFE6E3F1),
    surfaceVariant = Color(0xFF201F38),
    onSurfaceVariant = Color(0xFFB9B4D0),
    outline = Color(0xFF34324F),
    error = Color(0xFFFF7A8A),
)

private val contrastScheme = darkColorScheme(
    primary = Color(0xFFFFFF00),
    onPrimary = Color(0xFF000000),
    secondary = Color(0xFF00FFFF),
    background = Color(0xFF000000),
    onBackground = Color(0xFFFFFFFF),
    surface = Color(0xFF0A0A0A),
    onSurface = Color(0xFFFFFFFF),
    surfaceVariant = Color(0xFF151515),
    onSurfaceVariant = Color(0xFFFFFFFF),
    outline = Color(0xFF808080),
    error = Color(0xFFFF5555),
)

private val darkEditor = EditorColors(
    background = Color(0xFF1E1E1E), gutter = Color(0xFF252526), gutterText = Color(0xFF858585),
    text = Color(0xFFD4D4D4), comment = Color(0xFF6A9955), string = Color(0xFFCE9178),
    command = Color(0xFFDCDCAA), keyword = Color(0xFF569CD6), number = Color(0xFFB5CEA8),
    selector = Color(0xFF4EC9B0), error = Color(0xFFF48771), caret = Color(0xFFAEAFAD),
    selection = Color(0x553A6EA5),
)

private val lightEditor = EditorColors(
    background = Color(0xFFFFFFFF), gutter = Color(0xFFF3F3F3), gutterText = Color(0xFF8A8A8A),
    text = Color(0xFF1F1F1F), comment = Color(0xFF008000), string = Color(0xFFA31515),
    command = Color(0xFF795E26), keyword = Color(0xFF0000FF), number = Color(0xFF098658),
    selector = Color(0xFF267F99), error = Color(0xFFCD3131), caret = Color(0xFF1F1F1F),
    selection = Color(0x553A6EA5),
)

private val shizukuEditor = EditorColors(
    background = Color(0xFF12121F), gutter = Color(0xFF191932), gutterText = Color(0xFF6C6890),
    text = Color(0xFFE6E3F1), comment = Color(0xFF7B7499), string = Color(0xFFFFB4D2),
    command = Color(0xFF5BE7D2), keyword = Color(0xFF9C7BFF), number = Color(0xFFD6B4FF),
    selector = Color(0xFF7FD8FF), error = Color(0xFFFF7A8A), caret = Color(0xFF9C7BFF),
    selection = Color(0x558B5CF6),
)

private val contrastEditor = EditorColors(
    background = Color(0xFF000000), gutter = Color(0xFF0A0A0A), gutterText = Color(0xFFB0B0B0),
    text = Color(0xFFFFFFFF), comment = Color(0xFF9E9E9E), string = Color(0xFFFFFF00),
    command = Color(0xFF00FFFF), keyword = Color(0xFF00FF00), number = Color(0xFFFFA500),
    selector = Color(0xFFFF00FF), error = Color(0xFFFF5555), caret = Color(0xFFFFFF00),
    selection = Color(0x66FFFF00),
)

@Composable
fun MCSimTheme(theme: UiTheme, content: @Composable () -> Unit) {
    val scheme = when (theme) {
        UiTheme.Dark -> darkScheme
        UiTheme.Light -> lightScheme
        UiTheme.Shizuku -> shizukuScheme
        UiTheme.HighContrast -> contrastScheme
    }
    val editor = when (theme) {
        UiTheme.Dark -> darkEditor
        UiTheme.Light -> lightEditor
        UiTheme.Shizuku -> shizukuEditor
        UiTheme.HighContrast -> contrastEditor
    }
    val base = LocalMCSim.current
    val colors = base.copy(
        editor = editor,
        panel = scheme.surface,
        panelAlt = scheme.surfaceVariant,
        divider = scheme.outline,
        accent = scheme.primary,
        accentText = scheme.onPrimary,
        ok = if (theme == UiTheme.Light) Color(0xFF2E7D32) else Color(0xFF6A9955),
        warn = if (theme == UiTheme.Light) Color(0xFF9A6700) else Color(0xFFD7BA7D),
        bad = scheme.error,
    )
    CompositionLocalProvider(LocalMCSim provides colors) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

/** 用于设置页展示「跟随系统」时的判断，保留给将来扩展。 */
@Composable
fun systemPrefersDark(): Boolean = isSystemInDarkTheme()
