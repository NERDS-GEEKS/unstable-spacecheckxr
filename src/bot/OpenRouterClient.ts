// ═══════════════════════════════════════════════════════════════
// OpenRouter API Client (fetch-based, no npm packages)
// ═══════════════════════════════════════════════════════════════

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_API_KEY = ""; // Add your OpenRouter API key locally before deploying
const MODEL = "google/gemini-2.0-flash-001";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OpenRouterResponse {
  id: string;
  choices: {
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export async function chatCompletion(
  messages: ChatMessage[],
  jsonMode = true
): Promise<{ content: string; error: string | null }> {
  try {
    const body: Record<string, any> = {
      model: MODEL,
      messages,
      temperature: 0.4,
      max_tokens: 1024,
    };

    if (jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const response = await fetch(OPENROUTER_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": window.location.origin,
        "X-Title": "NavME AR Assistant",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("[OpenRouter] API error:", response.status, errText);
      return { content: "", error: `API error ${response.status}` };
    }

    const data: OpenRouterResponse = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "";
    return { content, error: null };
  } catch (e: any) {
    console.error("[OpenRouter] fetch error:", e);
    return { content: "", error: e.message || String(e) };
  }
}
