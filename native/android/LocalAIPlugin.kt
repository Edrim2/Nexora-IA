package br.com.edrim2.nexoraai

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.JSObject
import org.json.JSONObject
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.io.OutputStreamWriter
import java.util.concurrent.Executors

/**
 * LocalAI Capacitor plugin.
 *
 * Contrato único v1.0.0: ver `native/android/LocalAIContract.md`.
 *
 * Web (TypeScript) -> nativo:
 *   generate({
 *     prompt: string,                                          // obrigatório
 *     history: [{role, content}],                              // opcional
 *     maxTokens: int 1..4096,                                  // opcional, padrão 512
 *     temperature: double 0..2,                                // opcional, padrão 0.7
 *     systemPrompt: string,                                    // opcional
 *     requestId: string                                        // opcional
 *   })
 *
 * Nativo -> llama.cpp (OpenAI-compatible, http://127.0.0.1:9931):
 *   POST /v1/chat/completions { messages, max_tokens, temperature,
 *                               chat_template_kwargs { enable_thinking:false } }
 *
 * O campo legado `payload` NÃO faz parte do contrato.
 */
@CapacitorPlugin(name = "LocalAI")
class LocalAIPlugin : Plugin() {

    companion object {
        private const val SERVER = "http://127.0.0.1:9931"
        private const val CONTRACT_VERSION = "1.0.0"
        private const val ENGINE = "llama.cpp"

        private const val HEALTH_TIMEOUT_MS = 10000
        private const val MODELS_TIMEOUT_MS = 10000

        private const val MAX_PROMPT_CHARS = 32000
        private const val MAX_MESSAGE_CHARS = 32000
        private const val MAX_HISTORY_ENTRIES = 100
        private const val MAX_SYSTEM_CHARS = 8000
        private const val MAX_REQUEST_ID_CHARS = 128

        private const val DEFAULT_MAX_TOKENS = 512
        private const val MAX_TOKENS = 4096
        private const val MIN_TOKENS = 1

        private const val DEFAULT_TEMPERATURE = 0.7
        private const val MIN_TEMPERATURE = 0.0
        private const val MAX_TEMPERATURE = 2.0

        private val VALID_ROLES = listOf("system", "user", "assistant")

        private val executor = Executors.newSingleThreadExecutor()
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        executor.execute {
            val startedAt = System.currentTimeMillis()
            var available = false
            var stage = "/health"
            var message = "Servidor local indisponível."
            var model: String? = null

            try {
                val health = httpGet("$SERVER/health", HEALTH_TIMEOUT_MS)
                val healthMs = System.currentTimeMillis() - startedAt
                available = health.code in 200..299
                message = if (available) {
                    "Servidor local conectado. /health respondeu HTTP ${health.code} em ${healthMs} ms."
                } else {
                    "/health respondeu HTTP ${health.code} em ${healthMs} ms."
                }
            } catch (error: Exception) {
                available = false
                message = describeFailure(stage, error, System.currentTimeMillis() - startedAt)
            }

            if (available) {
                stage = "/v1/models"
                try {
                    val models = JSONObject(httpGet("$SERVER/v1/models", MODELS_TIMEOUT_MS).body)
                    val data = models.optJSONArray("data")
                    if (data != null && data.length() > 0) {
                        val id = data.optJSONObject(0)?.optString("id").orEmpty()
                        if (id.isNotEmpty()) model = id
                    }
                } catch (ignored: Exception) {
                    // O nome do modelo é opcional: sem ele o servidor continua disponível.
                    model = null
                }
            }

            val elapsedMs = System.currentTimeMillis() - startedAt

            val result = JSObject()
            result.put("available", available)
            result.put("engine", ENGINE)
            result.put("model", model)
            result.put("message", message)
            result.put("server", SERVER)
            result.put("contractVersion", CONTRACT_VERSION)
            result.put("stage", stage)
            result.put("elapsedMs", elapsedMs)
            call.resolve(result)
        }
    }

    @PluginMethod
    fun generate(call: PluginCall) {
        val raw = call.data
        val request = try {
            parseRequest(raw)
        } catch (error: ContractException) {
            call.reject(error.message ?: "Requisição LocalAI inválida.")
            return
        }

        executor.execute {
            var connection: HttpURLConnection? = null

            try {
                val body = JSONObject()
                    .put("messages", request.messages)
                    .put("max_tokens", request.maxTokens)
                    .put("temperature", request.temperature)
                    .put(
                        "chat_template_kwargs",
                        JSONObject().put("enable_thinking", false)
                    )

                connection = URL("$SERVER/v1/chat/completions")
                    .openConnection() as HttpURLConnection

                connection.connectTimeout = 10000
                connection.readTimeout = 180000
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")

                OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(body.toString())
                }

                val responseCode = connection.responseCode
                val stream = if (responseCode in 200..299) {
                    connection.inputStream
                } else {
                    connection.errorStream
                }
                val responseText = stream?.bufferedReader()?.use { it.readText() }.orEmpty()

                if (responseCode !in 200..299) {
                    throw Exception("Servidor respondeu HTTP $responseCode: $responseText")
                }

                val response = JSONObject(responseText)
                val text = extractText(response)
                    ?: throw Exception("O servidor retornou uma resposta vazia.")

                val result = JSObject()
                result.put("text", text)
                result.put("provider", "local")
                result.put("engine", ENGINE)
                result.put("model", extractModel(response))
                result.put("requestId", request.requestId)
                result.put("contractVersion", CONTRACT_VERSION)
                val usage = extractUsage(response)
                if (usage != null) result.put("usage", usage) else result.put("usage", JSONObject.NULL)

                call.resolve(result)

            } catch (error: Exception) {
                call.reject(error.message ?: "Falha ao gerar resposta local.")
            } finally {
                connection?.disconnect()
            }
        }
    }

    // ------------------------------------------------------------------
    // Validação (espelha src/ai/localAiContract.ts)
    // ------------------------------------------------------------------

    class ContractException(message: String) : Exception(message)
        data class LocalAIRequest(
        val prompt: String,
        val messages: JSONArray,
        val maxTokens: Int,
        val temperature: Double,
        val requestId: String?
    )

    private fun parseRequest(raw: JSONObject): LocalAIRequest {
        // `payload` não é mais suportado; exigimos `prompt`.
        if (!raw.has("prompt") || raw.isNull("prompt")) {
            throw ContractException(
                "Campo obrigatório ausente: prompt. O campo legado 'payload' não é mais suportado."
            )
        }

        val promptRaw = raw.optString("prompt", "")
        if (raw.opt("prompt") !is String) throw ContractException("prompt deve ser string.")

        val prompt = promptRaw.trim()
        if (prompt.isEmpty()) throw ContractException("A mensagem está vazia.")
        if (prompt.length > MAX_PROMPT_CHARS) {
            throw ContractException("prompt excede $MAX_PROMPT_CHARS caracteres.")
        }

        val messages = JSONArray()

        val systemPrompt = raw.optString("systemPrompt", "").trim()
        if (raw.has("systemPrompt") && !raw.isNull("systemPrompt")) {
            if (raw.opt("systemPrompt") !is String) {
                throw ContractException("systemPrompt deve ser string.")
            }
            if (systemPrompt.length > MAX_SYSTEM_CHARS) {
                throw ContractException("systemPrompt excede $MAX_SYSTEM_CHARS caracteres.")
            }
            if (systemPrompt.isNotEmpty()) {
                messages.put(JSONObject().put("role", "system").put("content", systemPrompt))
            }
        }

        val history = raw.optJSONArray("history")
        if (raw.has("history") && !raw.isNull("history")) {
            if (history == null) throw ContractException("history deve ser um array.")
            if (history.length() > MAX_HISTORY_ENTRIES) {
                throw ContractException("history excede $MAX_HISTORY_ENTRIES entradas.")
            }

            for (i in 0 until history.length()) {
                val item = history.optJSONObject(i)
                    ?: throw ContractException("history[$i]: entrada deve ser um objeto com role e content.")

                val role = item.opt("role")
                if (role !is String || role !in VALID_ROLES) {
                    throw ContractException(
                        "history[$i].role inválido. Permitidos: ${VALID_ROLES.joinToString(", ")}."
                    )
                }

                val content = item.opt("content")
                if (content !is String) throw ContractException("history[$i].content deve ser string.")
                if (content.length > MAX_MESSAGE_CHARS) {
                    throw ContractException("history[$i].content excede $MAX_MESSAGE_CHARS caracteres.")
                }

                messages.put(JSONObject().put("role", role).put("content", content))
            }
        }

        messages.put(JSONObject().put("role", "user").put("content", prompt))

        val maxTokens = if (!raw.has("maxTokens") || raw.isNull("maxTokens")) {
            DEFAULT_MAX_TOKENS
        } else {
            val value = raw.opt("maxTokens")
            val number = when (value) {
                is Int -> value
                is Long -> value.toInt()
                is Double -> {
                    if (value != Math.floor(value)) throw ContractException("maxTokens deve ser um inteiro.")
                    value.toInt()
                }
                else -> throw ContractException("maxTokens deve ser um inteiro.")
            }
            if (number < MIN_TOKENS || number > MAX_TOKENS) {
                throw ContractException("maxTokens deve estar entre $MIN_TOKENS e $MAX_TOKENS.")
            }
            number
        }

        val temperature = if (!raw.has("temperature") || raw.isNull("temperature")) {
            DEFAULT_TEMPERATURE
        } else {
            val value = raw.opt("temperature")
            val number = when (value) {
                is Int -> value.toDouble()
                is Long -> value.toDouble()
                is Double -> value
                is Float -> value.toDouble()
                else -> throw ContractException("temperature deve ser um número.")
            }
            if (number.isNaN() || number < MIN_TEMPERATURE || number > MAX_TEMPERATURE) {
                throw ContractException("temperature deve estar entre $MIN_TEMPERATURE e $MAX_TEMPERATURE.")
            }
            number
        }

        val requestId = if (!raw.has("requestId") || raw.isNull("requestId")) {
            null
        } else {
            val value = raw.opt("requestId")
            if (value !is String) throw ContractException("requestId deve ser string.")
            if (value.length > MAX_REQUEST_ID_CHARS) {
                throw ContractException("requestId excede $MAX_REQUEST_ID_CHARS caracteres.")
            }
            value
        }

        return LocalAIRequest(
            prompt = prompt,
            messages = messages,
            maxTokens = maxTokens,
            temperature = temperature,
            requestId = requestId
        )
    }

    private fun extractText(response: JSONObject): String? {
        val choices = response.optJSONArray("choices") ?: return null
        if (choices.length() == 0) return null
        val first = choices.optJSONObject(0) ?: return null
        val message = first.optJSONObject("message")
        val content = when {
            message != null -> message.optString("content", "")
            first.has("text") -> first.optString("text", "")
            else -> ""
        }
        val trimmed = content.trim()
        return if (trimmed.isEmpty()) null else trimmed
    }

    private fun extractModel(response: JSONObject): String? {
        val model = response.optString("model", "").trim()
        return if (model.isEmpty()) null else model
    }

    private fun extractUsage(response: JSONObject): JSONObject? {
        val usage = response.optJSONObject("usage") ?: return null
        val promptTokens = usage.optInt("prompt_tokens", -1)
        val completionTokens = usage.optInt("completion_tokens", -1)
        val totalTokens = usage.optInt("total_tokens", -1)
        if (promptTokens < 0 || completionTokens < 0 || totalTokens < 0) return null
        return JSONObject()
            .put("promptTokens", promptTokens)
            .put("completionTokens", completionTokens)
            .put("totalTokens", totalTokens)
    }

    /**
     * Descreve uma falha de conexão com a etapa, o tipo do erro,
     * a mensagem original e o tempo gasto. Ex.:
     * "etapa /health, SocketTimeoutException: connect timed out (10004 ms). Servidor esperado em ..."
     */
    private fun describeFailure(stage: String, error: Exception, elapsedMs: Long): String {
        val kind = error.javaClass.simpleName
        val detail = error.message ?: "sem detalhe"
        return "etapa $stage, $kind: $detail (${elapsedMs} ms). Servidor esperado em $SERVER."
    }

    private data class HttpResult(val code: Int, val body: String)

    private fun httpGet(url: String, timeoutMs: Int): HttpResult {
        var connection: HttpURLConnection? = null
        try {
            connection = URL(url).openConnection() as HttpURLConnection
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.requestMethod = "GET"
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            return HttpResult(code, body)
        } finally {
            connection?.disconnect()
        }
    }
}
