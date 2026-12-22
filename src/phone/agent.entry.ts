import type { AgentMessage } from '../shared/native';
import { createAgent } from './agent';

const page = window as unknown as Parameters<typeof createAgent>[0] & { webkit?: { messageHandlers?: Record<string, { postMessage(message: unknown): void }> } };
if (page === page.top && page.location.host === 'music.youtube.com' && !page.__atlasAgent) {
  page.__atlasAgent = createAgent(page, (message: AgentMessage) => page.webkit?.messageHandlers?.atlasPlayer?.postMessage(message));
}
