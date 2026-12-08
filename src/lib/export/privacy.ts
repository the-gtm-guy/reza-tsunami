import type { ResumeData } from "../schema/resumeSchema.ts";

/** File generation is not model inference: the candidate's supplied contact
 * block is resume content. Only remove private working material. Safe to use
 * both before transport and after server-side canonical schema validation. */
export function projectForDownload(resume: ResumeData): ResumeData {
  const { activeStakeholders: _stakeholders, ...publicResume } = resume;
  void _stakeholders;
  return {
    ...publicResume,
    contact: { ...resume.contact },
    workExperience: resume.workExperience.map(
      ({ interviewStarNotes: _notes, ...entry }) => ({
        ...entry,
        bullets: entry.bullets.map(({ confirmedWin: _proof, ...bullet }) => ({
          ...bullet,
          verifiedMetrics: [],
          rawText: "",
        })),
      }),
    ),
  };
}
