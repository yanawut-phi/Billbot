import { createInteractions, type InteractionDeps } from "./interactions";
import { createSlipFlow, type SlipFlowDeps } from "./slip-flow";

export function createHandlers(deps: SlipFlowDeps & InteractionDeps) {
  const flow = createSlipFlow(deps);
  return {
    processMessage: flow.processMessage,
    onInteraction: createInteractions(deps, flow),
  };
}
