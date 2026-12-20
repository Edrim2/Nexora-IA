
import { routeRequest, type CoreEnv } from "../src/router.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    const env: CoreEnv = {
      CORE_VERSION: process.env.CORE_VERSION ?? "0.1.0",
      CLOUD_API_URL: process.env.CLOUD_API_URL,
      CLOUD_API_KEY: process.env.CLOUD_API_KEY,
      CLOUD_MODEL: process.env.CLOUD_MODEL,
      NEXORA_API_KEY: process.env.NEXORA_API_KEY,
      NEXORA_MODEL: process.env.NEXORA_MODEL,
      NEXORA_UPSTREAM_MODEL: process.env.NEXORA_UPSTREAM_MODEL
      // Sem binding de Workers AI no servidor Node.
    };

    try {
      return await routeRequest(request, env);
    } catch {
      return Response.json(
        { error: { message: "Erro interno do NEXORA CORE." } },
        { status: 500 }
      );
    }
  }
};
