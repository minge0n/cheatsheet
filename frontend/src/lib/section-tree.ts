import type { TextbookSectionRecord } from "./types";

export type SectionHierarchy = {
  byId: Map<string, TextbookSectionRecord>;
  childrenOf: Map<string | null, Array<TextbookSectionRecord>>;
};

export type SectionTreeNode = {
  section: TextbookSectionRecord;
  level: number;
  children: Array<SectionTreeNode>;
};

export type SectionCheckState = boolean | "indeterminate";

function effectiveParentId(
  section: TextbookSectionRecord,
  byId: Map<string, TextbookSectionRecord>
): string | null {
  const parentId = section.parent_section_id;
  if (parentId === null || parentId === section.id || !byId.has(parentId)) {
    return null;
  }

  return parentId;
}

export function createSectionHierarchy(sections: Array<TextbookSectionRecord>): SectionHierarchy {
  const byId = new Map(
    sections.map((section): [string, TextbookSectionRecord] => [section.id, section])
  );
  const childrenOf = new Map<string | null, Array<TextbookSectionRecord>>();
  const ordered = [...sections].sort((a, b) => a.section_index - b.section_index);
  for (const section of ordered) {
    const parentId = effectiveParentId(section, byId);
    const siblings = childrenOf.get(parentId);
    if (siblings === undefined) {
      childrenOf.set(parentId, [section]);
    } else {
      siblings.push(section);
    }
  }

  return { byId, childrenOf };
}

function childrenOf(
  hierarchy: SectionHierarchy,
  parentId: string | null
): Array<TextbookSectionRecord> {
  return hierarchy.childrenOf.get(parentId) ?? [];
}

export function subtreeIds(hierarchy: SectionHierarchy, sectionId: string): Array<string> {
  const result: Array<string> = [];
  const visited = new Set<string>();
  const stack = [sectionId];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || visited.has(current)) {
      continue;
    }
    visited.add(current);
    result.push(current);
    for (const child of childrenOf(hierarchy, current)) {
      stack.push(child.id);
    }
  }

  return result;
}

function ancestorIds(hierarchy: SectionHierarchy, sectionId: string): Array<string> {
  const result: Array<string> = [];
  const visited = new Set<string>([sectionId]);
  let current = hierarchy.byId.get(sectionId);
  while (current !== undefined) {
    const parentId = effectiveParentId(current, hierarchy.byId);
    if (parentId === null || visited.has(parentId)) {
      break;
    }
    visited.add(parentId);
    result.push(parentId);
    current = hierarchy.byId.get(parentId);
  }

  return result;
}

export function sectionCheckState(
  hierarchy: SectionHierarchy,
  picked: ReadonlySet<string>,
  sectionId: string
): SectionCheckState {
  const ids = subtreeIds(hierarchy, sectionId);
  const pickedCount = ids.filter((id) => picked.has(id)).length;
  if (pickedCount === 0) {
    return false;
  }

  return pickedCount === ids.length ? true : "indeterminate";
}

export function toggleSectionSelection(
  hierarchy: SectionHierarchy,
  picked: ReadonlySet<string>,
  sectionId: string,
  checked: boolean
): Set<string> {
  const next = new Set(picked);
  const ancestors = ancestorIds(hierarchy, sectionId);
  if (!checked) {
    for (const id of [...subtreeIds(hierarchy, sectionId), ...ancestors]) {
      next.delete(id);
    }

    return next;
  }
  for (const id of subtreeIds(hierarchy, sectionId)) {
    next.add(id);
  }
  for (const ancestorId of ancestors) {
    const descendants = subtreeIds(hierarchy, ancestorId).filter((id) => id !== ancestorId);
    if (!descendants.every((id) => next.has(id))) {
      break;
    }
    next.add(ancestorId);
  }

  return next;
}

export function selectedSourceSectionIds(
  hierarchy: SectionHierarchy,
  picked: ReadonlySet<string>
): Array<string> {
  const result: Array<string> = [];
  const visited = new Set<string>();

  function visit(section: TextbookSectionRecord): void {
    if (visited.has(section.id)) {
      return;
    }
    visited.add(section.id);
    if (subtreeIds(hierarchy, section.id).every((id) => picked.has(id))) {
      result.push(section.id);

      return;
    }
    for (const child of childrenOf(hierarchy, section.id)) {
      visit(child);
    }
  }

  for (const root of childrenOf(hierarchy, null)) {
    visit(root);
  }

  return result;
}

export function buildSectionTree(
  hierarchy: SectionHierarchy,
  includeAuxiliary: boolean
): Array<SectionTreeNode> {
  const visited = new Set<string>();

  function collect(parentId: string | null, level: number): Array<SectionTreeNode> {
    const nodes: Array<SectionTreeNode> = [];
    for (const section of childrenOf(hierarchy, parentId)) {
      if (visited.has(section.id)) {
        continue;
      }
      visited.add(section.id);
      if (includeAuxiliary || section.section_kind === "content") {
        nodes.push({ section, level, children: collect(section.id, level + 1) });
      } else {
        nodes.push(...collect(section.id, level));
      }
    }

    return nodes;
  }

  return collect(null, 1);
}

export function maxTreeLevel(nodes: Array<SectionTreeNode>): number {
  return nodes.reduce((max, node) => Math.max(max, node.level, maxTreeLevel(node.children)), 0);
}

export function expandableSectionIds(nodes: Array<SectionTreeNode>, depth: number): Array<string> {
  return nodes.flatMap((node) =>
    node.children.length > 0 && node.level < depth
      ? [node.section.id, ...expandableSectionIds(node.children, depth)]
      : []
  );
}

export function visibleTreeRows(
  nodes: Array<SectionTreeNode>,
  depth: number,
  expanded: ReadonlySet<string>
): Array<SectionTreeNode> {
  return nodes.flatMap((node) =>
    node.level < depth && expanded.has(node.section.id)
      ? [node, ...visibleTreeRows(node.children, depth, expanded)]
      : [node]
  );
}
