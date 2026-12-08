import type { AcademicSection, AddDropAlias, Program } from '../types/phase2'

const WORD_ORDINALS: Record<string, string> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10'
}

export function normalizeClassLabel(value: string): string {
  let text = String(value ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/g, (m) => WORD_ORDINALS[m] ?? m)
    .replace(/(\d+)(st|nd|rd|th)\b/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
  return text
}

interface Signature {
  normalized: string
  semester: number | null
  sectionLetter: string | null
  programHint: string
}

export function classSignature(value: string): Signature {
  const normalized = normalizeClassLabel(value)
  const semesterMatch = normalized.match(/\b(\d{1,2})\b/)
  const semester = semesterMatch ? Number(semesterMatch[1]) : null

  const paren = normalized.match(/\(\s*([a-z])\s*\)/)
  let sectionLetter = paren ? paren[1] : null
  if (!sectionLetter) {
    const attached = normalized.match(/\b\d{1,2}\s*([a-z])\b/)
    if (attached) sectionLetter = attached[1]
  }
  if (!sectionLetter) {
    const trailing = normalized.match(/\b([a-z])$/)
    if (trailing && !['a', 'an', 'the'].includes(trailing[1])) sectionLetter = trailing[1]
  }

  const beforeNumber = semesterMatch
    ? normalized.slice(0, semesterMatch.index).trim()
    : normalized.replace(/\b([a-z])\s*$/, '').trim()
  const programHint = beforeNumber.replace(/[^a-z]/g, '')

  return { normalized, semester, sectionLetter, programHint }
}

function programCodeMatches(hint: string, programCode: string, programName: string): boolean {
  const code = normalizeClassLabel(programCode).replace(/\s+/g, '')
  const name = normalizeClassLabel(programName).replace(/\s+/g, '')
  if (!hint) return false
  if (code && (hint.includes(code) || code.includes(hint))) return true
  if (name && (hint.includes(name) || name.includes(hint))) return true
  return false
}

export function resolveClassSection(
  target: string,
  sections: AcademicSection[],
  programs: Program[],
  aliases: AddDropAlias[]
): AcademicSection | null {
  const normalized = normalizeClassLabel(target)
  if (!normalized) return null

  const exact = sections.find((s) => normalizeClassLabel(s.classLabel) === normalized)
  if (exact) return exact

  const alias = aliases.find((a) => normalizeClassLabel(a.alias) === normalized)
  if (alias) {
    const byAlias = sections.find((s) => s.id === alias.sectionId)
    if (byAlias) return byAlias
  }

  const targetSig = classSignature(target)
  if (targetSig.semester == null) return null

  const candidates = sections.filter((s) => {
    const sig = classSignature(s.classLabel)
    return (
      sig.semester === targetSig.semester &&
      targetSig.sectionLetter != null &&
      sig.sectionLetter === targetSig.sectionLetter
    )
  })
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]

  const programMap = new Map(programs.map((p) => [p.id, p]))
  const scored = candidates.filter((s) => {
    const p = programMap.get(s.programId)
    return p ? programCodeMatches(targetSig.programHint, p.programCode, p.programName) : false
  })
  if (scored.length === 1) return scored[0]
  return null
}

export function suggestAliasesForAddDrop(
  labels: string[],
  sections: AcademicSection[],
  programs: Program[],
  aliases: AddDropAlias[]
): Record<string, string | null> {
  const result: Record<string, string | null> = {}
  for (const label of labels) {
    const match = resolveClassSection(label, sections, programs, aliases)
    result[label] = match?.id ?? null
  }
  return result
}
