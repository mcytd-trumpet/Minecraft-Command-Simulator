package com.guantou.mcsim.nativeui.model

import org.json.JSONArray
import org.json.JSONObject

/** 引擎 JSON 的薄映射。字段名和 `src/engine/snapshot.ts`、`src/native/engine-api.ts` 一一对应。 */
data class WorldView(
    val tick: Int = 0,
    val gameTime: Int = 0,
    val timeOfDay: Int = 0,
    val day: Int = 0,
    val weather: String = "clear",
    val difficulty: String = "normal",
    val entities: List<EntityRow> = emptyList(),
    val blocks: List<BlockRow> = emptyList(),
    val blocksTruncated: Boolean = false,
    val scores: List<Pair<String, List<Pair<String, Int>>>> = emptyList(),
    val gamerules: List<Pair<String, String>> = emptyList(),
) {
    val clock: String
        get() {
            val minutes = ((timeOfDay % 24000) + 24000) % 24000
            // 6:00 是第 0 刻：Minecraft 的一天从日出算起。
            val total = (minutes + 6 * 1000) % 24000
            val h = total / 1000
            val m = (total % 1000) * 60 / 1000
            return "%02d:%02d".format(h, m)
        }

    val weatherText: String
        get() = when (weather) {
            "rain" -> "下雨"
            "thunder" -> "雷雨"
            else -> "晴朗"
        }

    companion object {
        fun from(o: JSONObject?): WorldView {
            if (o == null || o.has("error")) return WorldView()
            val entities = o.optJSONArray("entities").mapObjects { e ->
                EntityRow(
                    id = e.optInt("id"),
                    type = e.optString("type"),
                    name = e.optString("name").ifEmpty { null },
                    x = e.pos(0),
                    y = e.pos(1),
                    z = e.pos(2),
                    rotYaw = e.optJSONArray("rot")?.optDouble(0) ?: 0.0,
                    tags = e.optJSONArray("tags").strings(),
                    health = e.optDouble("health", 20.0),
                    maxHealth = e.optDouble("maxHealth", 20.0),
                    gamemode = e.optString("gamemode"),
                )
            }
            val blocks = o.optJSONArray("blocks").mapObjects { b ->
                BlockRow(b.pos(0).toDouble(), b.pos(1).toDouble(), b.pos(2).toDouble(), b.optString("id"), b.optString("command").ifEmpty { null })
            }
            val scores = mutableListOf<Pair<String, List<Pair<String, Int>>>>()
            o.optJSONObject("scores")?.let { s ->
                for (obj in s.keys()) {
                    val holders = mutableListOf<Pair<String, Int>>()
                    val h = s.optJSONObject(obj)
                    if (h != null) for (k in h.keys()) holders += k to h.optInt(k)
                    scores += obj to holders.sortedBy { it.first }
                }
            }
            val rules = mutableListOf<Pair<String, String>>()
            o.optJSONObject("gamerules")?.let { g -> for (k in g.keys()) rules += k to g.opt(k).toString() }
            return WorldView(
                tick = o.optInt("tick"),
                gameTime = o.optInt("gameTime"),
                timeOfDay = o.optInt("timeOfDay"),
                day = o.optInt("day"),
                weather = o.optString("weather", "clear"),
                difficulty = o.optString("difficulty", "normal"),
                entities = entities,
                blocks = blocks,
                blocksTruncated = o.optBoolean("blocksTruncated"),
                scores = scores.sortedBy { it.first },
                gamerules = rules.sortedBy { it.first },
            )
        }
    }
}

data class EntityRow(
    val id: Int,
    val type: String,
    val name: String?,
    val x: Double,
    val y: Double,
    val z: Double,
    val rotYaw: Double,
    val tags: List<String>,
    val health: Double,
    val maxHealth: Double,
    val gamemode: String,
) {
    val label: String get() = name ?: "${type.substringAfterLast(':')}#$id"
}

data class BlockRow(val x: Double, val y: Double, val z: Double, val id: String, val command: String?) {
    val label: String get() = "${id.substringAfterLast(':')} (${x.toInt()}, ${y.toInt()}, ${z.toInt()})"
}

data class ChainRow(val name: String, val line: Int, val blocks: Int, val position: List<Int>?, val facing: String) {
    val title: String get() = if (name.isEmpty()) "chain@$line" else name
}

data class Diagnostic(val line: Int, val column: Int?, val message: String)

data class LogLine(val text: String, val tick: Int, val kind: String)

data class LoadResult(
    val ok: Boolean,
    val diagnostics: List<Diagnostic>,
    val chains: List<ChainRow>,
    val functions: List<String>,
    val tests: List<String>,
    val world: WorldView,
    val error: String? = null,
) {
    companion object {
        fun from(o: JSONObject): LoadResult {
            val err = o.optString("error").ifEmpty { null }
            return LoadResult(
                ok = o.optBoolean("ok"),
                diagnostics = o.optJSONArray("diagnostics").mapObjects {
                    Diagnostic(it.optInt("line"), if (it.has("column")) it.optInt("column") else null, it.optString("message"))
                },
                chains = o.optJSONArray("chains").mapObjects {
                    ChainRow(
                        name = it.optString("name"),
                        line = it.optInt("line"),
                        blocks = it.optInt("blocks"),
                        position = it.optJSONArray("position")?.let { p -> (0 until p.length()).map { i -> p.optInt(i) } },
                        facing = it.optString("facing"),
                    )
                },
                functions = o.optJSONArray("functions").strings(),
                tests = o.optJSONArray("tests").strings(),
                world = WorldView.from(o.optJSONObject("world")),
                error = err,
            )
        }
    }
}

/* ------------------------------------------------------------------ 小工具 */

private fun JSONObject.pos(i: Int): Double = optJSONArray("pos")?.optDouble(i) ?: 0.0

private fun JSONArray?.strings(): List<String> {
    if (this == null) return emptyList()
    return (0 until length()).map { optString(it) }
}

private inline fun <T> JSONArray?.mapObjects(f: (JSONObject) -> T): List<T> {
    if (this == null) return emptyList()
    val out = ArrayList<T>(length())
    for (i in 0 until length()) optJSONObject(i)?.let { out += f(it) }
    return out
}
