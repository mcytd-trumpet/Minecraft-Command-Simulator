package com.guantou.mcsim.nativeui.model

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.guantou.mcsim.nativeui.engine.Engine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

enum class UiTheme(val label: String) {
    Dark("深色"),
    Light("浅色"),
    Shizuku("Shizuku 蓝"),
    HighContrast("高对比"),
}

enum class Panel(val label: String) {
    Editor("脚本"),
    World("世界"),
    Log("日志"),
    Console("控制台"),
    Settings("设置"),
    Plugin("插件"),
}

/**
 * 原生壳的全部可变状态与动作。
 *
 * 只有它是「会动的东西」：Compose 读这里的 `mutableStateOf`，动作统一走 [call]，把引擎的
 * JSON 摊平到状态里。编辑不重建仿真（只 `check` 诊断），点「重载」才 `load`。
 */
class AppState(
    private val engine: Engine,
    private val scope: CoroutineScope,
    private val context: Context,
) {
    var text by mutableStateOf("")
        private set
    var fileName by mutableStateOf("未命名.mcsim")
        private set
    var documentUri by mutableStateOf<Uri?>(null)
        private set
    var dirty by mutableStateOf(false)
        private set

    var chains by mutableStateOf<List<ChainRow>>(emptyList())
        private set
    var diagnostics by mutableStateOf<List<Diagnostic>>(emptyList())
        private set
    var world by mutableStateOf(WorldView())
        private set
    var logs by mutableStateOf<List<LogLine>>(emptyList())
        private set
    var tick by mutableStateOf(0)
        private set
    var loaded by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var playing by mutableStateOf(false)
        private set
    var tps by mutableStateOf(20)
        private set
    var selectedChain by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf("")
        private set
    var theme by mutableStateOf(UiTheme.Dark)
        private set
    var panel by mutableStateOf(Panel.Editor)
        private set
    var showInspector by mutableStateOf(true)
        private set
    var selectedEntity by mutableStateOf<EntityRow?>(null)
        private set
    var engineReady by mutableStateOf(false)
        private set

    /* ---------------------------------------------------------------- 插件面板 */

    var pluginId by mutableStateOf<String?>(null)
        private set
    var pluginTitle by mutableStateOf("")
        private set
    var pluginBlocks by mutableStateOf<List<PluginBlock>>(emptyList())
        private set
    var pluginForm by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var pluginBusy by mutableStateOf(false)
        private set
    /** 引擎要求保存文件；界面层取走后调用 [pluginClearSave]。 */
    var pluginSave by mutableStateOf<PluginSave?>(null)
        private set
    /** 引擎要求打开文件；每次 +1 触发一次文件选择器。 */
    var pluginOpenTick by mutableStateOf(0)
        private set

    private var pluginOpenAction = "imported"
    private var pluginRefresh: kotlinx.coroutines.Job? = null

    private var playJob: kotlinx.coroutines.Job? = null

    fun chooseTheme(t: UiTheme) { theme = t }
    fun showPanel(p: Panel) { panel = p }
    fun chooseChain(c: String?) { selectedChain = c }
    fun updateTps(v: Int) { tps = v.coerceIn(1, 200) }
    fun toggleInspector(v: Boolean) { showInspector = v }
    fun selectEntity(e: EntityRow?) { selectedEntity = e }
    fun say(s: String) { status = s }

    fun boot() {
        if (engineReady) return
        scope.launch {
            busy = true
            val demo = runCatching { context.assets.open("samples/demo.mcsim").bufferedReader().use { it.readText() } }
                .getOrElse { "# 新的脚本\nchain main at (0, 64, 0):\n    /say hello\n" }
            val result = runCatching { withContext(Dispatchers.IO) { engine.call("load", JSONObject().put("text", demo)) } }
            busy = false
            result.onSuccess {
                engineReady = true
                text = demo
                applyLoad(it)
                fileName = "demo.mcsim"
                dirty = false
                status = "引擎已就绪 · ${chains.size} 条链"
            }.onFailure {
                status = "引擎启动失败：${it.message}"
            }
        }
    }

    fun edit(newText: String) {
        if (newText == text) return
        text = newText
        dirty = true
        scope.launch {
            // 输入停顿后才检查：每次按键都解析会在这类脚本上明显掉帧。
            kotlinx.coroutines.delay(350)
            if (text != newText) return@launch
            runCatching { withContext(Dispatchers.IO) { engine.call("check", JSONObject().put("text", text)) } }
                .onSuccess { applyCheck(it) }
        }
    }

    fun open(text: String, uri: Uri?, name: String) {
        documentUri = uri
        fileName = name
        this.text = text
        reload()
    }

    fun newDocument() {
        val sample = "# 新的脚本\nchain main at (0, 64, 0):\n    /say hello\n"
        documentUri = null
        fileName = "未命名.mcsim"
        text = sample
        dirty = false
        reload()
    }

    fun markSaved(uri: Uri?, name: String) {
        documentUri = uri
        fileName = name
        dirty = false
        status = "已保存 $name"
    }

    /** 重载：重建仿真，世界回到脚本声明的初始状态。 */
    fun reload() {
        scope.launch {
            busy = true
            val r = runCatching { withContext(Dispatchers.IO) { engine.call("load", JSONObject().put("text", text)) } }
            busy = false
            r.onSuccess {
                logs = emptyList()
                loaded = true
                dirty = false
                applyLoad(it)
                status = if (diagnostics.isEmpty()) "已重载" else "${diagnostics.size} 条诊断"
            }.onFailure { status = "重载失败：${it.message}" }
        }
    }

    fun advance(ticks: Int, withWorld: Boolean = true) {
        if (!engineReady) return
        scope.launch {
            val r = runCatching {
                withContext(Dispatchers.IO) {
                    engine.call("advance", JSONObject().put("ticks", ticks).put("world", withWorld))
                }
            }
            r.onSuccess { applyAction(it) }
                .onFailure { status = "执行失败：${it.message}"; playing = false }
        }
    }

    fun step() {
        if (!engineReady) return
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { engine.call("step") } }
                .onSuccess { applyAction(it); it.optJSONObject("step")?.let { s -> status = stepText(s) } }
                .onFailure { status = "单步失败：${it.message}" }
        }
    }

    fun runOnce() {
        act("runOnce") { "已运行一次" }
    }

    fun activate() {
        act("activate") { "已激活" }
    }

    fun deactivate() {
        act("deactivate") { "已停用" }
    }

    fun reset() {
        act("reset") { "已回到第 0 刻" }
    }

    private fun act(method: String, done: () -> String) {
        if (!engineReady) return
        scope.launch {
            val args = JSONObject()
            selectedChain?.let { args.put("chain", it) }
            runCatching { withContext(Dispatchers.IO) { engine.call(method, args) } }
                .onSuccess { applyAction(it); status = done() }
                .onFailure { status = "操作失败：${it.message}" }
        }
    }

    fun command(text: String) {
        if (!engineReady || text.isBlank()) return
        scope.launch {
            val r = runCatching {
                withContext(Dispatchers.IO) {
                    engine.call("command", JSONObject().put("text", text.trim()))
                }
            }
            r.onSuccess {
                applyAction(it)
                val ok = it.optBoolean("ok")
                val msg = it.optString("message")
                status = if (ok) "已执行 $text" else "执行失败${if (msg.isNotEmpty()) "：$msg" else ""}"
                if (!ok && msg.isNotEmpty()) addLog(LogLine(msg, tick, "trace"))
            }.onFailure { status = "执行失败：${it.message}" }
        }
    }

    fun togglePlay() {
        if (!engineReady) return
        if (playing) {
            playJob?.cancel()
            playing = false
            status = "已暂停在第 $tick 刻"
            return
        }
        playing = true
        playJob = scope.launch {
            var frames = 0
            while (playing) {
                val r = runCatching {
                    withContext(Dispatchers.IO) {
                        engine.call("advance", JSONObject().put("ticks", 1).put("world", false))
                    }
                }
                if (r.isFailure) { playing = false; status = "播放中断：${r.exceptionOrNull()?.message}"; break }
                applyAction(r.getOrThrow())
                frames++
                if (frames % 5 == 0) refreshWorld()
                kotlinx.coroutines.delay((1000 / tps).toLong().coerceAtLeast(10))
            }
        }
    }

    fun refreshWorld() {
        if (!engineReady) return
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { engine.call("world") } }
                .onSuccess { world = WorldView.from(it); tick = it.optInt("tick", tick) }
        }
    }

    fun export(kind: String): List<Pair<String, String>> {
        if (!engineReady) return emptyList()
        val args = JSONObject().put("kind", kind)
        selectedChain?.let { args.put("chain", it) }
        val r = runCatching { engine.call("export", args) }
        return r.getOrNull()?.optJSONArray("files")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                arr.optJSONObject(i)?.let { o -> o.optString("name") to o.optString("content") }
            }
        } ?: emptyList()
    }

    /* ---------------------------------------------------------------- 插件面板 */

    fun openPlugin(id: String) {
        if (!engineReady) return
        pluginRefresh?.cancel()
        pluginId = id
        pluginTitle = ""
        pluginBlocks = emptyList()
        pluginForm = emptyMap()
        pluginBusy = true
        panel = Panel.Plugin
        scope.launch {
            val r = runCatching { withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, "", emptyMap(), null)) } }
            pluginBusy = false
            r.onSuccess { applyPlugin(it, first = true) }
                .onFailure { status = "面板打不开：${it.message}" }
        }
    }

    fun closePlugin() {
        pluginRefresh?.cancel()
        pluginId = null
        pluginBlocks = emptyList()
        pluginForm = emptyMap()
    }

    /** 输入框每敲一下就改本地表单（即时回显），再防抖把整份表单交给引擎重算。 */
    fun pluginInput(key: String, value: String) {
        pluginForm = pluginForm + (key to value)
        val id = pluginId ?: return
        pluginRefresh?.cancel()
        pluginRefresh = scope.launch {
            kotlinx.coroutines.delay(260)
            val r = runCatching { withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, "", pluginForm, null)) } }
            r.onSuccess { applyPlugin(it, first = false) }
        }
    }

    fun pluginAct(action: String, data: JSONObject? = null) {
        val id = pluginId ?: return
        pluginBusy = true
        scope.launch {
            val r = runCatching { withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, action, pluginForm, data)) } }
            pluginBusy = false
            r.onSuccess { applyPlugin(it, first = false) }
                .onFailure { status = "面板操作失败：${it.message}" }
        }
    }

    /** 文件选择器读完之后把字节交回引擎。 */
    fun pluginImported(name: String, base64: String) {
        val id = pluginId ?: return
        pluginBusy = true
        scope.launch {
            val data = JSONObject().put("name", name).put("base64", base64)
            val r = runCatching {
                withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, pluginOpenAction, pluginForm, data)) }
            }
            pluginBusy = false
            r.onSuccess { applyPlugin(it, first = false) }
                .onFailure { status = "导入失败：${it.message}" }
        }
    }

    fun pluginClearSave() {
        pluginSave = null
    }

    private fun panelArgs(id: String, action: String, form: Map<String, String>, data: JSONObject?): JSONObject {
        val f = JSONObject()
        for ((k, v) in form) f.put(k, v)
        return JSONObject().put("id", id).put("action", action).put("form", f).apply { if (data != null) put("data", data) }
    }

    private fun applyPlugin(o: JSONObject, first: Boolean) {
        val reply = PluginReply.from(o)
        if (first) pluginForm = reply.formValues
        if (reply.formPatch.isNotEmpty()) pluginForm = pluginForm + reply.formPatch
        if (reply.title.isNotEmpty()) pluginTitle = reply.title
        pluginBlocks = reply.blocks
        reply.toast?.let { status = it }
        reply.insert?.let { inserted ->
            val next = if (text.isBlank()) inserted else text.trimEnd() + "\n\n" + inserted
            edit(next)
            status = "已插入 ${inserted.lineSequence().count()} 行"
        }
        reply.save?.let { pluginSave = it }
        if (reply.openStructure) {
            pluginOpenAction = reply.openAction
            pluginOpenTick++
        }
        reply.jump?.let {
            status = "第 $it 行"
            panel = Panel.Editor
        }
    }

    /* ---------------------------------------------------------------- 内部 */

    private fun applyLoad(o: JSONObject) {
        val res = LoadResult.from(o)
        if (res.error != null) {
            status = res.error
            loaded = false
            return
        }
        chains = res.chains
        diagnostics = res.diagnostics
        world = res.world
        tick = res.world.tick
        loaded = true
        if (selectedChain != null && chains.none { it.name == selectedChain }) selectedChain = null
    }

    private fun applyCheck(o: JSONObject) {
        val res = LoadResult.from(o)
        if (res.error != null) return
        chains = res.chains
        diagnostics = res.diagnostics
    }

    private fun applyAction(o: JSONObject) {
        if (o.has("error")) { status = o.optString("error"); return }
        tick = o.optInt("tick", tick)
        o.optJSONArray("events")?.let { arr ->
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                addLog(LogLine(e.optString("text"), e.optInt("tick"), e.optString("kind")))
            }
        }
        o.optJSONObject("world")?.let { world = WorldView.from(it) }
    }

    private fun addLog(line: LogLine) {
        val next = logs + line
        logs = if (next.size > 500) next.takeLast(500) else next
    }

    private fun stepText(s: JSONObject): String {
        val kind = s.optString("kind")
        if (kind == "tick") return "第 ${s.optInt("tick")} 刻结束"
        val ok = if (s.has("ok") && !s.isNull("ok")) s.optBoolean("ok") else null
        val result = when {
            s.optBoolean("skipped") -> "没有执行"
            ok == true -> "成功"
            ok == false -> "失败"
            else -> ""
        }
        return "单步 · ${s.optString("chain")} 第 ${s.optInt("index")} 个 · 第 ${s.optInt("line")} 行：$result"
    }
}
