export type AgentIdentitySource = "mtls" | "test-header";

export type AgentIdentity = {
  agentId: string;
  source: AgentIdentitySource;
};

/** Populated on authenticated wallet routes after the auth pre-handler runs. */
export type RequestAgentContext = {
  identity: AgentIdentity;
};

declare module "fastify" {
  interface FastifyRequest {
    agentContext?: RequestAgentContext;
  }
}
