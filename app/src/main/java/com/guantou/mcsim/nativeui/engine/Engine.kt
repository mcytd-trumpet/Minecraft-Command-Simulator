package com.guantou.mcsim.nativeui.engine

import android.content.res.AssetManager
import app.cash.quickjs.QuickJs
import org.json.JSONObject
import java.io.Closeable
import java.util.concurrent.Executors

/**
 * QuickJS 里的模拟器引擎。
 *
 * 引擎本身是仓库里的 TypeScript（parser / commands / world / clock / export），由
 * `vite build --config vite.native.config.ts` 打成 `assets/engine/engine.js`，末尾挂一个
 * `MCSimHandle(method, argsJsonJson) -> json`。这里只做三件事：起一个单线程、把包喂进去、
 * 按方法名转发调用。字符串进字符串出，不做对象桥接，也没有生命周期问题。
 *
 * 所有调用都排在同一个线程上：QuickJS 不是线程安全的，而引擎有可变世界状态。
 */
class Engine(private val assets: AssetManager) : Closeable {
    private val thread = Executors.newSingleThreadExecutor { r -> Thread(r, "mcsim-engine") }
    private var js: QuickJs? = null
    private var bootError: String? = null
    private var started = false

    /** 在引擎线程上执行 [block]，异常转成 EngineException 抛回调用方。 */
    fun <T> run(block: (QuickJs) -> T): T {
        val task = java.util.concurrent.FutureTask<T> {
            val qjs = boot()
            block(qjs)
        }
        thread.execute(task)
        return try {
            task.get()
        } catch (e: java.util.concurrent.ExecutionException) {
            throw EngineException(e.cause?.message ?: "engine failure", e.cause)
        }
    }

    private fun boot(): QuickJs {
        js?.let { return it }
        bootError?.let { throw EngineException(it, null) }
        try {
            val created = QuickJs.create()
            val code = assets.open("engine/engine.js").bufferedReader().use { it.readText() }
            created.evaluate(code)
            js = created
            started = true
            return created
        } catch (e: Throwable) {
            bootError = e.message ?: e.toString()
            throw EngineException("引擎启动失败：$bootError", e)
        }
    }

    /** 调一个引擎方法，返回解析好的 JSON；`{}` 表示没有参数。 */
    fun call(method: String, args: JSONObject = JSONObject()): JSONObject {
        val json = args.toString()
        val raw = run { qjs -> qjs.evaluate("MCSimHandle(${quote(method)}, ${quote(json)})") }
        val text = (raw as? String) ?: return JSONObject().put("error", "引擎没有返回字符串：$raw")
        return JSONObject(text)
    }

    val isBooted: Boolean get() = js != null
    val error: String? get() = bootError
    val everStarted: Boolean get() = started

    override fun close() {
        thread.execute {
            runCatching { js?.close() }
            js = null
        }
        thread.shutdown()
    }

    private fun quote(s: String): String =
        JSONObject.quote(s)
            // JSON 允许裸的 U+2028/2029，JS 源码里它们是换行符：不转义会打断表达式。
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
}

class EngineException(message: String, cause: Throwable?) : Exception(message, cause)
