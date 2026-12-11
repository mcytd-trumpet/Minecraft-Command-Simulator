package com.guantou.mcsim.nativeui

import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.documentfile.provider.DocumentFile
import com.guantou.mcsim.MainActivity
import com.guantou.mcsim.nativeui.engine.Engine
import com.guantou.mcsim.nativeui.model.AppState
import com.guantou.mcsim.nativeui.model.PluginSave
import com.guantou.mcsim.nativeui.ui.MCSimApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/**
 * 原生界面的入口：Compose 画全部 UI，引擎在 QuickJS 里跑，文件走 SAF。
 *
 * 和 [MainActivity]（WebView 壳）并存：桌面上的两个图标各自直达一套界面，同一份 APK、
 * 同一套引擎与脚本格式，随时可以对照。
 */
class NativeActivity : ComponentActivity() {
    private lateinit var engine: Engine

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        engine = Engine(assets)

        setContent {
            val scope = rememberCoroutineScope()
            val state = remember { AppState(engine, scope, applicationContext) }
            LaunchedEffect(Unit) { state.boot() }

            var pendingExport by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
            var pendingPluginSave by remember { mutableStateOf<PluginSave?>(null) }

            fun writeTo(uri: Uri, text: String) {
                scope.launch {
                    val ok = runCatching {
                        withContext(Dispatchers.IO) {
                            contentResolver.openOutputStream(uri, "wt")?.use { out ->
                                out.write(text.toByteArray(Charsets.UTF_8))
                            } ?: throw IOException("无法写入 $uri")
                        }
                    }
                    state.say(if (ok.isSuccess) "已写入 ${uri.lastPathSegment}" else "保存失败：${ok.exceptionOrNull()?.message}")
                }
            }

            val openDoc = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                if (uri != null) {
                    val text = runCatching {
                        contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                    }.getOrNull()
                    if (text != null) {
                        val name = DocumentFile.fromSingleUri(this@NativeActivity, uri)?.name ?: "未命名.mcsim"
                        runCatching { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                        state.open(text, uri, name)
                    } else {
                        state.say("读取失败")
                    }
                }
            }

            val createDoc = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
                if (uri != null) {
                    if (pendingExport.isEmpty()) {
                        writeTo(uri, state.text)
                        state.markSaved(uri, DocumentFile.fromSingleUri(this@NativeActivity, uri)?.name ?: state.fileName)
                    } else {
                        writeTo(uri, pendingExport.first().second)
                        pendingExport = emptyList()
                    }
                }
            }

            /* ---------------------------------------------------- 插件面板的文件 */

            val pluginOpen = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                if (uri == null) {
                    state.say("没有选择文件")
                } else {
                    scope.launch {
                        val r = runCatching {
                            withContext(Dispatchers.IO) {
                                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                                    ?: throw IOException("读不到 $uri")
                                val name = DocumentFile.fromSingleUri(this@NativeActivity, uri)?.name ?: "structure.bdx"
                                name to Base64.encodeToString(bytes, Base64.NO_WRAP)
                            }
                        }
                        r.onSuccess { (name, b64) -> state.pluginImported(name, b64) }
                            .onFailure { state.say("打开失败：${it.message}") }
                    }
                }
            }

            val pluginSaveDoc = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
                val save = pendingPluginSave
                if (uri != null && save != null) {
                    scope.launch {
                        val r = runCatching {
                            withContext(Dispatchers.IO) {
                                val bytes = Base64.decode(save.base64, Base64.DEFAULT)
                                contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) }
                                    ?: throw IOException("写不进 $uri")
                            }
                        }
                        state.say(if (r.isSuccess) "已保存 ${save.name}" else "保存失败：${r.exceptionOrNull()?.message}")
                        pendingPluginSave = null
                        state.pluginClearSave()
                    }
                } else {
                    pendingPluginSave = null
                    state.pluginClearSave()
                }
            }

            LaunchedEffect(state.pluginOpenTick) {
                if (state.pluginOpenTick > 0) pluginOpen.launch(arrayOf("*/*"))
            }

            LaunchedEffect(state.pluginSave) {
                state.pluginSave?.let { save ->
                    pendingPluginSave = save
                    pluginSaveDoc.launch(save.name)
                }
            }

            val pickTree = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                if (uri != null && pendingExport.isNotEmpty()) {
                    val files = pendingExport
                    pendingExport = emptyList()
                    scope.launch {
                        val r = runCatching {
                            withContext(Dispatchers.IO) {
                                val dir = DocumentFile.fromTreeUri(this@NativeActivity, uri)
                                    ?: throw IOException("无法打开目录")
                                for ((name, content) in files) {
                                    val doc = dir.findFile(name) ?: dir.createFile("text/plain", name)
                                        ?: throw IOException("无法创建 $name")
                                    contentResolver.openOutputStream(doc.uri, "wt")?.use { out ->
                                        out.write(content.toByteArray(Charsets.UTF_8))
                                    }
                                }
                                files.size
                            }
                        }
                        state.say(
                            if (r.isSuccess) "已导出 ${r.getOrNull()} 个文件"
                            else "导出失败：${r.exceptionOrNull()?.message}",
                        )
                    }
                }
            }

            Box(
                Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.safeDrawing),
            ) {
                MCSimApp(
                    state = state,
                    onOpen = { openDoc.launch(arrayOf("*/*")) },
                    onSave = {
                        val uri = state.documentUri
                        if (uri != null) writeTo(uri, state.text) else {
                            pendingExport = emptyList()
                            createDoc.launch(state.fileName)
                        }
                    },
                    onSaveAs = {
                        pendingExport = emptyList()
                        createDoc.launch(state.fileName)
                    },
                    onExport = { kind ->
                        val files = state.export(kind)
                        if (files.isEmpty()) {
                            state.say("没有可导出的内容")
                        } else if (files.size == 1) {
                            pendingExport = files
                            createDoc.launch(files.first().first)
                        } else {
                            pendingExport = files
                            pickTree.launch(null)
                        }
                    },
                    onOpenClassic = {
                        startActivity(Intent(this@NativeActivity, MainActivity::class.java))
                        finish()
                    },
                )
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (::engine.isInitialized) engine.close()
    }
}
