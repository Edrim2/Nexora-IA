
import { routeRequest, type CoreEnv } from "./router.ts";

export default {
  async fetch(
    request: Request,
    env: CoreEnv
  ): Promise<Response> {
    const origin = request.headers.get("Origin");
    const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map(item => item.trim())
      .filter(Boolean);

    const corsHeaders: Record<string, string> = {
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    };
    if (allowedOrigins.length === 0) {
      corsHeaders["Access-Control-Allow-Origin"] = "*";
    } else if (origin && allowedOrigins.includes(origin)) {
      corsHeaders["Access-Control-Allow-Origin"] = origin;
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    try {
      const response = await routeRequest(request, env);

      const headers = new Headers(response.headers);

      // Sem origem permitida, não deixa o "*" do router vazar.
      if (!corsHeaders["Access-Control-Allow-Origin"]) {
        headers.delete("Access-Control-Allow-Origin");
      }
      for (const [key, value] of Object.entries(corsHeaders)) {
        headers.set(key, value);
      }

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
      });
    } catch {
      return Response.json(
        { error: "Erro interno do NEXORA CORE." },
        {
          status: 500,
          headers: corsHeaders
        }
      );
    }
  }
};
