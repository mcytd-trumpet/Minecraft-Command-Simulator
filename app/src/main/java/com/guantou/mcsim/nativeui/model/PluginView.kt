package com.guantou.mcsim.nativeui.model

import org.json.JSONArray
import org.json.JSONObject

/**
 * 引擎侧面板描述（`src/native/panels/types.ts`）的 Kotlin 映射。
 *
 * 面板的业务逻辑全在引擎里：这里只负责把 block 画出来、把用户的操作发回去。
 */
sealed interface PluginBlock {
    data class Section(val title: String) : PluginBlock
    data class Form(val fields: List<PluginField>) : PluginBlock
    data class Actions(val items: List<PluginAction>) : PluginBlock
    data class Note(val tone: String, val text: String) : PluginBlock
    data class TextBlock(val title: String?, val value: String, val mono: Boolean, val wrap: Boolean) : PluginBlock
    data class Table(val head: List<String>, val rows: List<List<String>>) : PluginBlock
    data class ListBlock(val items: List<PluginItem>) : PluginBlock
    data class Plot(val title: String?, val points: List<FloatArray>, val xLabel: String, val yLabel: String) : PluginBlock
    data class Scene(
        val aspect: Float,
        val polys: List<PluginPoly>,
        val dots: List<PluginDot>,
        val segs: List<PluginSeg>,
        val labels: List<PluginLabel>,
    ) : PluginBlock
}

data class PluginField(
    val key: String,
    val label: String,
    val kind: String,
    val value: String,
    val options: List<Pair<String, String>>,
    val hint: String?,
    val rows: Int,
    val group: String?,
    val wide: Boolean,
)

data class PluginAction(val key: String, val label: String, val primary: Boolean, val active: Boolean, val enabled: Boolean)

data class PluginItem(
    val key: String,
    val title: String,
    val subtitle: String?,
    val mark: String?,
    val lines: List<String>,
    val action: String?,
)

data class PluginPoly(val pts: List<FloatArray>, val fill: Int, val stroke: Int?)

data class PluginDot(val x: Float, val y: Float, val r: Float, val color: Int)

data class PluginSeg(val x1: Float, val y1: Float, val x2: Float, val y2: Float, val color: Int, val width: Float)

data class PluginLabel(val x: Float, val y: Float, val text: String, val color: Int?)

class PluginSave(val name: String, val base64: String)

/** 引擎要求 Kotlin 代发的一次 HTTP 请求（AI 面板用）。 */
data class PluginRequest(
    val id: String,
    val url: String,
    val headers: Map<String, String>,
    val body: String,
    val stream: Boolean,
)

data class PluginReply(
    val title: String,
    val blocks: List<PluginBlock>,
    /** 钉在底部、不随内容滚动的一块（输入区）。 */
    val fixed: List<PluginBlock>,
    /** 首次打开时的表单值。 */
    val formValues: Map<String, String>,
    /** 动作之后要并回表单的值。 */
    val formPatch: Map<String, String>,
    val insert: String?,
    val save: PluginSave?,
    /** 非空表示要打开文件选择器；值是文件种类（structure / chat）。 */
    val openKind: String,
    val openAction: String,
    val request: PluginRequest?,
    val cancel: String?,
    val store: String?,
    val clipboard: String?,
    val jump: Int?,
    val toast: String?,
) {
    companion object {
        fun from(o: JSONObject): PluginReply {
            val view = o.optJSONObject("view") ?: JSONObject()
            val blocks = view.optJSONArray("blocks").mapObjects { block -> parseBlock(block) }.filterNotNull()
            val fixed = view.optJSONArray("fixed").mapObjects { block -> parseBlock(block) }.filterNotNull()
            val form = LinkedHashMap<String, String>()
            for (b in blocks) {
                if (b is PluginBlock.Form) for (f in b.fields) if (!form.containsKey(f.key)) form[f.key] = f.value
            }
            val patch = LinkedHashMap<String, String>()
            o.optJSONObject("formPatch")?.let { p -> for (k in p.keys()) patch[k] = p.optString(k) }
            val save = o.optJSONObject("save")?.let { PluginSave(it.optString("name"), it.optString("base64")) }
            val jump = if (o.has("jump") && !o.isNull("jump")) o.optInt("jump") else null
            val request = o.optJSONObject("request")?.let { r ->
                val headers = LinkedHashMap<String, String>()
                r.optJSONObject("headers")?.let { h -> for (k in h.keys()) headers[k] = h.optString(k) }
                PluginRequest(
                    id = r.optString("id"),
                    url = r.optString("url"),
                    headers = headers,
                    body = r.optString("body"),
                    stream = r.optBoolean("stream", true),
                )
            }
            return PluginReply(
                title = view.optString("title"),
                blocks = blocks,
                fixed = fixed,
                formValues = form,
                formPatch = patch,
                insert = o.optString("insert").ifEmpty { null },
                save = save,
                openKind = o.optString("open"),
                openAction = o.optString("openAction", "imported"),
                request = request,
                cancel = o.optString("cancel").ifEmpty { null },
                store = o.optString("store").ifEmpty { null },
                clipboard = o.optString("clipboard").ifEmpty { null },
                jump = jump,
                toast = o.optString("toast").ifEmpty { null },
            )
        }
    }
}

private fun parseBlock(o: JSONObject): PluginBlock? = when (o.optString("kind")) {
    "section" -> PluginBlock.Section(o.optString("title"))
    "form" -> PluginBlock.Form(
        o.optJSONArray("fields").mapObjects { f ->
            PluginField(
                key = f.optString("key"),
                label = f.optString("label"),
                kind = f.optString("kind", "text"),
                value = f.optString("value"),
                options = f.optJSONArray("options").mapObjects { it.optString("value") to it.optString("label") },
                hint = f.optString("hint").ifEmpty { null },
                rows = f.optInt("rows", 0),
                group = f.optString("group").ifEmpty { null },
                wide = f.optBoolean("wide"),
            )
        },
    )
    "actions" -> PluginBlock.Actions(
        o.optJSONArray("items").mapObjects { a ->
            PluginAction(
                key = a.optString("key"),
                label = a.optString("label"),
                primary = a.optBoolean("primary"),
                active = a.optBoolean("active"),
                enabled = if (a.has("enabled")) a.optBoolean("enabled") else true,
            )
        },
    )
    "note" -> PluginBlock.Note(o.optString("tone", "muted"), o.optString("text"))
    "text" -> PluginBlock.TextBlock(
        o.optString("title").ifEmpty { null },
        o.optString("value"),
        mono = if (o.has("mono")) o.optBoolean("mono") else true,
        wrap = o.optBoolean("wrap"),
    )
    "table" -> PluginBlock.Table(
        o.optJSONArray("head").strings(),
        o.optJSONArray("rows").mapArrays(),
    )
    "list" -> PluginBlock.ListBlock(
        o.optJSONArray("items").mapObjects { i ->
            PluginItem(
                key = i.optString("key"),
                title = i.optString("title"),
                subtitle = i.optString("subtitle").ifEmpty { null },
                mark = i.optString("mark").ifEmpty { null },
                lines = i.optJSONArray("lines").strings(),
                action = i.optString("action").ifEmpty { null },
            )
        },
    )
    "plot" -> PluginBlock.Plot(
        o.optString("title").ifEmpty { null },
        o.optJSONArray("points").mapArrays().map { r -> floatArrayOf(r.getOrNull(0)?.toFloatOrNull() ?: 0f, r.getOrNull(1)?.toFloatOrNull() ?: 0f) },
        o.optString("xLabel"),
        o.optString("yLabel"),
    )
    "scene" -> PluginBlock.Scene(
        aspect = o.optDouble("aspect", 0.75).toFloat(),
        polys = o.optJSONArray("polys").mapObjects { p ->
            PluginPoly(
                p.optJSONArray("pts").mapArrays().map { r -> floatArrayOf(r.getOrNull(0)?.toFloatOrNull() ?: 0f, r.getOrNull(1)?.toFloatOrNull() ?: 0f) },
                colorOf(p.optString("fill"), 0xFF888888.toInt()),
                p.optString("stroke").ifEmpty { null }?.let { colorOf(it, 0xFFFFFFFF.toInt()) },
            )
        },
        dots = o.optJSONArray("dots").mapObjects { d ->
            PluginDot(d.optDouble("x").toFloat(), d.optDouble("y").toFloat(), d.optDouble("r").toFloat(), colorOf(d.optString("color"), 0xFFFFFFFF.toInt()))
        },
        segs = o.optJSONArray("segs").mapObjects { s ->
            PluginSeg(
                s.optDouble("x1").toFloat(), s.optDouble("y1").toFloat(),
                s.optDouble("x2").toFloat(), s.optDouble("y2").toFloat(),
                colorOf(s.optString("color"), 0xFF666666.toInt()), s.optDouble("width", 1.0).toFloat(),
            )
        },
        labels = o.optJSONArray("labels").mapObjects { l ->
            PluginLabel(l.optDouble("x").toFloat(), l.optDouble("y").toFloat(), l.optString("text"), l.optString("color").ifEmpty { null }?.let { c -> colorOf(c, 0xFFFFFFFF.toInt()) })
        },
    )
    else -> null
}

private fun colorOf(text: String, fallback: Int): Int {
    if (text.length != 7 || text[0] != '#') return fallback
    return try {
        val r = text.substring(1, 3).toInt(16)
        val g = text.substring(3, 5).toInt(16)
        val b = text.substring(5, 7).toInt(16)
        0xFF000000.toInt() or (r shl 16) or (g shl 8) or b
    } catch (_: NumberFormatException) {
        fallback
    }
}

private fun JSONArray?.strings(): List<String> {
    if (this == null) return emptyList()
    return (0 until length()).map { optString(it) }
}

private fun JSONArray?.mapArrays(): List<List<String>> {
    if (this == null) return emptyList()
    return (0 until length()).mapNotNull { i ->
        optJSONArray(i)?.let { row -> (0 until row.length()).map { row.optString(it) } }
    }
}

private inline fun <T> JSONArray?.mapObjects(f: (JSONObject) -> T): List<T> {
    if (this == null) return emptyList()
    val out = ArrayList<T>(length())
    for (i in 0 until length()) optJSONObject(i)?.let { out += f(it) }
    return out
}
