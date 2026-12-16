import { searchTools } from './search.js';
import { inspectVideo } from './inspect-video.js';
import { blenderTool } from '../render/blender-tools.js';
import { infoForm } from './generate-form-for-info-collection.js';
import { audioJobs } from './audio-jobs.js';
import { batchFiles } from './batch-files.js';
import { motionTools } from '../render/hyperframes-tools.js';
import { workspacePath } from '../workspace/workspace-files.js';
import { workspaceTools } from '../workspace/workspace-tools.js';
import { generateAudio } from './generate-audio.js';
import { presentFiles } from './present-files.js';
import { updatePlan } from './update-plan.js';

export function createTools(
  root,
  {
    fileCards = false,
    forms = false,
    audioEnv = process.env,
    search = {},
    searchCache,
    generationArgs,
    jobs = audioJobs(generateAudio(root, audioEnv)),
  } = {},
) {
  const motion = motionTools(root, workspacePath, generationArgs);
  const workspace = workspaceTools(root);
  return [
    ...workspace,
    ...searchTools(root, search, searchCache),
    ...batchFiles(
      root,
      workspace.find((t) => t.name === 'read'),
      workspace.find((t) => t.name === 'write'),
    ),
    presentFiles(root, fileCards, motion.canDeliver),
    motion.hyperframes,
    blenderTool(root),
    motion.mediaProbe,
    inspectVideo(root),
    updatePlan,
    ...(forms ? [infoForm(jobs)] : []),
    jobs.start,
    jobs.wait,
  ];
}
