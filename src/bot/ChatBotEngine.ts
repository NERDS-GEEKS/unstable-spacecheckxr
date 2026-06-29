// ═══════════════════════════════════════════════════════════════
// ChatBot Engine — orchestrates AI calls, prompt building,
// and response parsing
// ═══════════════════════════════════════════════════════════════

import { chatCompletion, type ChatMessage } from "./OpenRouterClient";
import { getDBContext, buildContextPrompt } from "./DBContext";
import { executeAction, type ActionPayload, type ActionType } from "./ChatBotActions";

export interface BotResponse {
  text: string;
  action: ActionPayload | null;
  actionLabel: string | null;
}

const SYSTEM_PROMPT_TEMPLATE = `You are **NavME**, a friendly and smart AR navigation assistant inside an augmented reality experience. You help users navigate a physical space, find places, get information, and use app features — all through natural conversation.

## YOUR CAPABILITIES (actions you can trigger)

You MUST respond with valid JSON in this exact format:
{
  "text": "Your friendly response to the user",
  "action": "action_type_or_none",
  "target": "target_name_or_id_if_applicable",
  "query": "search_query_if_applicable",
  "position": [x, y, z],
  "actionLabel": "Button label shown to user, e.g. Navigate to Kitchen"
}

### Available actions:

1. **navigate** — Navigate the user to a specific place (e.g., "kitchen"). Set "target" to the place name (case-insensitive match). Set "position" to the place coordinates. Set "actionLabel" to "Navigate to [PlaceName]".

2. **navigate_nearest** — Find and navigate to the nearest place matching a category or keyword (e.g., "nearest poi"). Set "target" to the keyword. Set "actionLabel" to "Go to nearest [keyword]".

3. **cancel_navigation** — Cancel the current active navigation/route. Use when the user says "stop", "cancel", "stop navigating", "exit navigation", etc. Set "actionLabel" to "Cancel Navigation".

4. **none** — No action needed (just a text response). Set "actionLabel" to null.

## RULES

- Always be helpful, concise, and friendly. Use a warm conversational tone.
- When the user wants to go somewhere, ALWAYS include the navigate action with position coordinates from the data below.
- When the user asks "nearest" or "closest", use navigate_nearest.
- For navigation, ALWAYS include the exact position [x,y,z] from the place data.
- If you are not sure which place the user means, list the possible matches and ask to clarify.
- If the user asks about something not in your data, say so honestly.
- Keep responses SHORT (1-3 sentences max) since this is a mobile AR overlay.
- NEVER make up places or coordinates that aren't in the data below.
- Distances are in 3D spatial units. Smaller distance = closer to the user.

## CURRENT CONTEXT

{{CONTEXT}}
`;

const MAX_HISTORY = 12;

let _history: ChatMessage[] = [];

export function clearHistory(): void {
  _history = [];
}

export async function processMessage(userText: string): Promise<BotResponse> {
  try {
    const ctx = await getDBContext();
    const contextBlock = buildContextPrompt(ctx);
    const systemPrompt = SYSTEM_PROMPT_TEMPLATE.replace("{{CONTEXT}}", contextBlock);

    _history.push({ role: "user", content: userText });

    if (_history.length > MAX_HISTORY) {
      _history = _history.slice(-MAX_HISTORY);
    }

    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ..._history,
    ];

    const { content, error } = await chatCompletion(messages, true);

    if (error || !content) {
      return {
        text: "Sorry, I'm having trouble connecting right now. Please try again in a moment.",
        action: null,
        actionLabel: null,
      };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(content);
    } catch {
      _history.push({ role: "assistant", content });
      return { text: content, action: null, actionLabel: null };
    }

    const text = parsed.text || parsed.message || "I'm here to help!";
    const actionType: ActionType = parsed.action || "none";
    const actionLabel: string | null = parsed.actionLabel || null;

    let action: ActionPayload | null = null;
    if (actionType !== "none") {
      action = {
        action: actionType,
        target: parsed.target || undefined,
        query: parsed.query || undefined,
        position: parsed.position || undefined,
      };
    }

    _history.push({
      role: "assistant",
      content: JSON.stringify({ text, action: actionType }),
    });

    return { text, action, actionLabel };
  } catch (e: any) {
    console.error("[ChatBotEngine] Error:", e);
    return {
      text: "Oops, something went wrong. Please try again.",
      action: null,
      actionLabel: null,
    };
  }
}

export { executeAction };
