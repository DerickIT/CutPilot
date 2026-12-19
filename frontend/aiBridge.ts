import { Call } from '@wailsio/runtime';

export type AIKind = 'llm' | 'asr';
export type AIProfile = {
  provider: string;
  protocol: string;
  base_url: string;
  model: string;
  language: string;
};
export type PublicAIProfile = AIProfile & { key_configured: boolean; test_status: 'unavailable' | 'untested' | 'testing' | 'pass' | 'failed' };
export type LLMTestResult = {
  provider: string; model: string; status: 'pass' | 'failed';
  text: boolean; tool_calling: boolean; json_schema: boolean;
  latency_ms: number; input_tokens: number; output_tokens: number; usage_available: boolean;
};
export const testLLM = (): Promise<LLMTestResult> => Call.ByName('cutpilot/internal/app.AIService.TestLLM');
export type PublicAIConfig = { llm: PublicAIProfile; asr: PublicAIProfile; cloud_policy: string };
export type CloudNotice = {
  token: string;
  expires: string;
  scope: {
    project_id: string;
    source_hash: string;
    purpose: 'analysis' | 'test';
    recipient: string;
    endpoint: string;
    model: string;
    data: 'extracted-mono-flac' | 'instruction+transcript+project-summary+template-summary' | 'synthetic-test-sample';
  };
};
// Fixed host methods only. This module never sends network requests or persists keys.
export const getPublicAIConfig = (): Promise<PublicAIConfig> => Call.ByName('cutpilot/internal/app.AIService.GetPublicConfig');
export const saveLLMProfile = (profile: AIProfile): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.SaveLLMProfile', profile);
export const saveASRProfile = (profile: AIProfile): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.SaveASRProfile', profile);
export const setAISecret = (kind: AIKind, secret: string): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.SetSecret', kind, secret);
export const deleteAISecret = (kind: AIKind): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.DeleteSecret', kind);
export const presentConsent = (projectID: string, kind: AIKind, purpose: 'analysis' | 'test' = 'analysis'): Promise<CloudNotice> => Call.ByName('cutpilot/internal/app.AIService.PresentConsent', projectID, kind, purpose);
export const acceptConsent = (token: string): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.AcceptConsent', token);
export const dismissConsent = (token: string): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.DismissConsent', token);
export const revokeConsent = (projectID: string, kind: AIKind, purpose: 'analysis' | 'test' = 'analysis'): Promise<void> => Call.ByName('cutpilot/internal/app.AIService.RevokeConsent', projectID, kind, purpose);
