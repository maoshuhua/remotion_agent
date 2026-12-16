import {defineTool} from '@earendil-works/pi-coding-agent';
import {Type} from 'typebox';
import {normalizePlan, planStatuses} from '../shared/plan.js';

export const updatePlan = defineTool({
  name: 'update_plan',
  label: 'Update plan',
  description: 'Send the full ordered plan at each stage transition and reconcile it before the final answer. Mark only verified work completed. Keep unfinished steps, with at most one in_progress. This tool does not execute steps.',
  parameters: Type.Object({
    phase: Type.Optional(Type.String({enum:['creative','files','delivery'],
      description:'Next stage. creative includes coding and visual review. files is only for mechanical file operations. delivery covers export and verification.'})),
    explanation: Type.Optional(Type.String()),
    plan: Type.Array(Type.Object({
      step: Type.String({minLength: 1, pattern: '\\S'}),
      status: Type.Union(planStatuses.map(status => Type.Literal(status))),
    }, {additionalProperties: false}), {minItems: 1}),
  }, {additionalProperties: false}),
  executionMode: 'sequential',
  async execute(_id, input) {
    return {content: [{type: 'text', text: 'Plan updated'}], details: normalizePlan(input)};
  },
});
