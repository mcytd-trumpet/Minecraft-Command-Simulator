package com.guantou.mcsim.nativeui.model

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.guantou.mcsim.nativeui.engine.Engine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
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
    /** 钉在面板底部的块（AI 的输入区）。 */
    var pluginFixed by mutableStateOf<List<PluginBlock>>(emptyList())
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
    /** 每次输入 +1；回包时对不上就说明有更新的一次输入，旧结果直接丢。 */
    private var pluginRev = 0
    /** 面板要持久化的状态（AI 的设置就在这里），按面板 id 分开存。 */
    private var pluginStore: String? = null
    private var httpJob: kotlinx.coroutines.Job? = null
    private var httpConn: java.net.HttpURLConnection? = null
    private val prefs by lazy { context.getSharedPreferences("plugin-store", Context.MODE_PRIVATE) }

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
        abortHttp()
        pluginId = id
        pluginTitle = ""
        pluginBlocks = emptyList()
        pluginFixed = emptyList()
        pluginForm = emptyMap()
        pluginStore = prefs.getString("store:$id", null)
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
        abortHttp()
        pluginId = null
        pluginBlocks = emptyList()
        pluginFixed = emptyList()
        pluginForm = emptyMap()
        pluginStore = null
    }

    /** 输入框每敲一下就改本地表单（即时回显），再防抖把整份表单交给引擎重算。 */
    fun pluginInput(key: String, value: String) {
        pluginForm = pluginForm + (key to value)
        val id = pluginId ?: return
        val rev = ++pluginRev
        pluginRefresh?.cancel()
        pluginRefresh = scope.launch {
            kotlinx.coroutines.delay(260)
            val r = runCatching { withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, "", pluginForm, null)) } }
            // 用户在等回包的这 260ms 里又敲了字：这次的结果已经过期，丢掉，
            // 否则旧值会写回表单，正在输入的框会跳回上一个字符（输入法还会被打断）。
            if (rev != pluginRev) return@launch
            r.onSuccess { applyPlugin(it, first = false) }
        }
    }

    fun pluginAct(action: String, data: JSONObject? = null) {
        val id = pluginId ?: return
        pluginRev++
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
        pluginRev++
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
        // 宿主数据：面板比 Kotlin 更知道该怎么用，这里只负责如实送上。
        val host = JSONObject()
        // 脚本全文只给 AI 面板：它要拼系统提示词；别的面板不需要，每次按键都塞一遍没必要。
        if (id == "ai") {
            host.put("script", text)
            val diag = org.json.JSONArray()
            for (d in diagnostics.take(60)) diag.put(JSONObject().put("line", d.line).put("message", d.message))
            host.put("diagnostics", diag)
        }
        pluginStore?.let { host.put("store", it) }
        if (data != null) for (k in data.keys()) host.put(k, data.get(k))
        return JSONObject().put("id", id).put("action", action).put("form", f).put("data", host)
    }

    private fun applyPlugin(o: JSONObject, first: Boolean) {
        val reply = PluginReply.from(o)
        if (first) pluginForm = reply.formValues
        if (reply.formPatch.isNotEmpty()) pluginForm = pluginForm + reply.formPatch
        if (reply.title.isNotEmpty()) pluginTitle = reply.title
        pluginBlocks = reply.blocks
        pluginFixed = reply.fixed
        reply.toast?.let { status = it }
        reply.insert?.let { inserted ->
            val next = if (text.isBlank()) inserted else text.trimEnd() + "\n\n" + inserted
            edit(next)
            status = "已插入 ${inserted.lineSequence().count()} 行"
        }
        reply.save?.let { pluginSave = it }
        if (reply.openKind.isNotEmpty()) {
            pluginOpenAction = reply.openAction
            pluginOpenTick++
        }
        reply.clipboard?.let { copyToClipboard(it) }
        reply.store?.let { json ->
            pluginStore = json
            pluginId?.let { id -> prefs.edit().putString("store:$id", json).apply() }
        }
        reply.cancel?.let { abortHttp() }
        reply.request?.let { startHttp(it) }
        reply.jump?.let {
            status = "第 $it 行"
            panel = Panel.Editor
        }
    }

    private fun copyToClipboard(text: String) {
        runCatching {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            cm.setPrimaryClip(android.content.ClipData.newPlainText("mcsim", text))
        }
    }

    /* ---------------------------------------------------------------- AI 的网络请求 */

    private fun abortHttp() {
        httpJob?.cancel()
        httpJob = null
        runCatching { httpConn?.disconnect() }
        httpConn = null
    }

    /**
     * 把面板描述的 HTTP 请求发出去，再把增量喂回同一个面板。
     *
     * 面板自己不碰网络，只描述「发什么」；这里只管发和收，收到一段就调一次 `delta`，
     * 面板照常走它自己的状态机。请求体（提示词、历史）一个字都不在这边拼。
     */
    private fun startHttp(req: PluginRequest) {
        abortHttp()
        val id = pluginId ?: return
        httpJob = scope.launch {
            val channel = kotlinx.coroutines.channels.Channel<String>(kotlinx.coroutines.channels.Channel.UNLIMITED)

            suspend fun feed(action: String, body: String) {
                val data = JSONObject().put("id", req.id).put("text", body)
                val r = runCatching {
                    withContext(Dispatchers.IO) { engine.call("panel", panelArgs(id, action, pluginForm, data)) }
                }
                r.onSuccess { applyPlugin(it, first = false) }
            }

            // 读线程只管把片段塞进队列，界面更新留在主线程做，两边不抢状态。
            // 异常必须在这里收成 Result：async 里漏出去的异常会直接打崩父协程（整页闪退），
            // 哪怕外面 await 的地方包了 runCatching 也没用——连接失败、断流都会走到这条路。
            val worker = async(Dispatchers.IO) {
                try {
                    runCatching { post(req) { chunk -> channel.trySend(chunk).isSuccess } }
                } finally {
                    channel.close()
                }
            }

            val piece = StringBuilder()
            var last = System.currentTimeMillis()
            for (chunk in channel) {
                piece.append(chunk)
                val now = System.currentTimeMillis()
                if (piece.length >= 160 || now - last >= 90) {
                    feed("delta", piece.toString())
                    piece.setLength(0)
                    last = now
                }
            }
            if (piece.isNotEmpty()) feed("delta", piece.toString())

            val outcome = worker.await()
            outcome.onSuccess { feed("done", it) }
                .onFailure { e ->
                    if (e is kotlinx.coroutines.CancellationException) return@launch
                    feed("fail", httpError(req, e))
                }
            httpConn = null
        }
    }

    /** 阻塞式 POST；`onChunk` 在 IO 线程上被逐段回调（只用于流式）。 */
    private fun post(req: PluginRequest, onChunk: (String) -> Unit): String {
        val conn = (java.net.URL(req.url).openConnection() as java.net.HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 120_000
            doOutput = true
            setRequestProperty("Accept", if (req.stream) "text/event-stream" else "application/json")
            for ((k, v) in req.headers) setRequestProperty(k, v)
        }
        httpConn = conn
        try {
            val bytes = req.body.toByteArray(Charsets.UTF_8)
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val body = conn.errorStream?.bufferedReader()?.use { it.readText() } ?: ""
                throw java.io.IOException("HTTP $code：${errorText(body)}")
            }
            if (!req.stream) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                return contentOf(body) ?: throw java.io.IOException("响应里没有正文：${body.take(300)}")
            }
            val full = StringBuilder()
            conn.inputStream.bufferedReader().use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    if (!line.startsWith("data:")) continue
                    val payload = line.removePrefix("data:").trim()
                    if (payload == "[DONE]") break
                    val delta = deltaOf(payload) ?: continue
                    if (delta.isEmpty()) continue
                    full.append(delta)
                    onChunk(delta)
                }
            }
            return full.toString()
        } finally {
            runCatching { conn.disconnect() }
        }
    }

    private fun deltaOf(payload: String): String? = runCatching {
        val o = JSONObject(payload)
        val choice = o.optJSONArray("choices")?.optJSONObject(0) ?: return@runCatching null
        choice.optJSONObject("delta")?.optString("content")?.takeIf { it.isNotEmpty() }
            ?: choice.optJSONObject("message")?.optString("content")
    }.getOrNull()

    private fun contentOf(body: String): String? = runCatching {
        JSONObject(body).optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")?.optString("content")
    }.getOrNull()

    private fun errorText(body: String): String = runCatching {
        JSONObject(body).optJSONObject("error")?.optString("message")?.takeIf { it.isNotEmpty() }
    }.getOrNull() ?: body.take(400)

    /**
     * 网络错误说人话。
     *
     * 直接摊 `Unexpected end of stream on Connection{...}` 对用户没有任何用；这里按最常见的几种
     * 情况给一句中文，再把原文括在末尾，方便排查又不至于看不懂。
     */
    private fun httpError(req: PluginRequest, e: Throwable): String {
        val raw = e.message ?: e.toString()
        val host = runCatching { java.net.URI(req.url).host }.getOrNull() ?: req.url
        val plain = when {
            e is java.net.UnknownHostException -> "找不到主机 $host：检查地址拼写或网络"
            e is java.net.ConnectException -> "连不上 $host：服务没在跑，或者端口不对"
            e is java.net.SocketTimeoutException -> "等 $host 回应超时了"
            raw.contains("Connection refused", true) -> "连不上 $host：服务没在跑，或者端口不对"
            raw.contains("Connection reset", true) || raw.contains("Unexpected end of stream", true) ->
                "连接被 $host 中断了（服务提前挂断）"
            raw.contains("cleartext", true) -> "系统拦了明文 http：只有 127.0.0.1 / localhost 能用 http://，别的地址请用 https://"
            raw.contains("SSL", true) || raw.contains("Trust anchor", true) -> "TLS 握手失败：证书不被信任"
            else -> null
        }
        return if (plain != null) "$plain\n（$raw）" else raw.ifEmpty { "请求失败" }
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
