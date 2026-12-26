import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  History,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  checkWeekPublishGate,
  contentBlockInputSchema,
  cohortInputSchema,
  isPlatformVideoPath,
  programmeInputSchema,
  reorderByDirection,
  weekInputSchema,
} from '../../domain/engine.ts';
import { resolveWeekModules } from '../../domain/progressionEngine.ts';
import { filterAdminTabsByPermissions } from '../../domain/superAdminEngine.ts';
import { METRIC_FRAMEWORK_VERSION } from '../../domain/metricFramework.ts';
import { syncOfficialMetricFrameworkV1 } from '../../services/intelligenceService.ts';
import {
  listAuditLogsFilteredPaginated,
  listUsersPaginated,
} from '../../services/superAdminService.ts';
import {
  createCohort,
  createContentBlock,
  createProgrammeVersion,
  createProgrammeWithInitialVersion,
  deleteContentBlock,
  enrollUserInCohort,
  initializeMetricRegistry,
  listBlockRevisions,
  listBlocks,
  listCohortMemberships,
  listCohorts,
  listDeliveredWeeksForCohort,
  listMetricDefinitions,
  listProgrammes,
  listProgrammeVersions,
  listWeeks,
  publishWeekToCohort,
  reorderBlocksBatch,
  saveWeek,
  seedInitialProgrammeTemplate,
  toggleDeliveredWeekRelease,
  updateCohort,
  updateContentBlockWithRevision,
  updateDeliveredWeekProgressionPolicy,
  updateDeliveredWeekSchedule,
} from '../../services/firestoreService.ts';
import { VideoUploadField } from './VideoUploadField.tsx';
import {
  BLOCK_TYPE_LABELS,
  BlockType,
  PHASE1_ENABLED_BLOCK_TYPES,
  SECTION_LABELS,
  STATUS_LABELS,
  SectionKey,
  WEEKLY_SECTIONS,
  type AdminPermission,
  type AuditLog,
  type Cohort,
  type CohortMembership,
  type ContentBlock,
  type ContentRevision,
  type CurriculumWeek,
  COHORT_ROLE_LABELS,
  type DeliveredWeek,
  type MetricDefinition,
  type Programme,
  type ProgrammeVersion,
  type UserProfile,
  type WeekModule,
} from '../../types/domain.ts';
import { BlockRenderer } from '../common/BlockRenderer.tsx';
import { AcademicBanner, FC_IMAGERY } from '../common/DesignPrimitives.tsx';
import { PaginationControls } from '../common/PaginationControls.tsx';
import { useCursorPagination } from '../../hooks/useCursorPagination.ts';
import { AdminAssessmentPanel } from './AdminAssessmentPanel.tsx';
import { AdminCommunityPanel } from './AdminCommunityPanel.tsx';
import { AdminLivePodsPanel } from './AdminLivePodsPanel.tsx';
import { AdminIntelligencePanel } from './AdminIntelligencePanel.tsx';
import { AdminEcosystemPanel } from './AdminEcosystemPanel.tsx';

type AdminTab = 'programmes' | 'cohorts' | 'assessments' | 'live_pods' | 'intelligence' | 'ecosystem' | 'metrics' | 'audit';

const ADMIN_TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'programmes', label: 'Programmes' },
  { id: 'cohorts', label: 'Cohorts & Access' },
  { id: 'assessments', label: 'Activities & Assessment' },
  { id: 'live_pods', label: 'Live & Cohort Pods' },
  { id: 'intelligence', label: 'Academic Intelligence' },
  { id: 'ecosystem', label: 'Ecosystem & Graduation' },
  { id: 'metrics', label: 'Metric Registry' },
  { id: 'audit', label: 'Audit Trail' },
];

interface AdminStudioProps {
  actor: UserProfile;
  isSuperAdmin?: boolean;
  permissions?: AdminPermission[];
}

export function AdminStudio({ actor, isSuperAdmin = false, permissions = [] }: AdminStudioProps) {
  const canViewAudit = isSuperAdmin || permissions.includes('audit.view');
  const visibleTabs = useMemo(
    () => filterAdminTabsByPermissions(ADMIN_TABS, isSuperAdmin, permissions),
    [isSuperAdmin, permissions],
  );
  const [tab, setTab] = useState<AdminTab>(() => visibleTabs[0]?.id ?? 'programmes');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Core state
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [selectedProgId, setSelectedProgId] = useState<string>('');
  const [versions, setVersions] = useState<ProgrammeVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [weeks, setWeeks] = useState<CurriculumWeek[]>([]);
  const [selectedWeekId, setSelectedWeekId] = useState<string>('');
  const [blocks, setBlocks] = useState<ContentBlock[]>([]);

  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [selectedCohortId, setSelectedCohortId] = useState<string>('');
  const [memberships, setMemberships] = useState<CohortMembership[]>([]);
  const [deliveredWeeks, setDeliveredWeeks] = useState<DeliveredWeek[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);

  const [metrics, setMetrics] = useState<MetricDefinition[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  const auditPagination = useCursorPagination<AuditLog>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listAuditLogsFilteredPaginated({
        page,
        pageSize,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === tab)) {
      setTab(visibleTabs[0].id);
    }
  }, [tab, visibleTabs]);

  useEffect(() => {
    if (tab === 'audit' && canViewAudit) {
      void auditPagination.loadPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, canViewAudit]);

  // Modal / drawer state
  const [showCreateProg, setShowCreateProg] = useState(false);
  const [showCreateWeek, setShowCreateWeek] = useState(false);
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [editingBlock, setEditingBlock] = useState<ContentBlock | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisions, setRevisions] = useState<ContentRevision[]>([]);
  const [revisionTargetTitle, setRevisionTargetTitle] = useState('');
  const [publishCohortId, setPublishCohortId] = useState('');
  const [publishReleaseDate, setPublishReleaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [publishGateReasons, setPublishGateReasons] = useState<string[]>([]);

  // Form states
  const [progForm, setProgForm] = useState({ code: '', title: '', description: '', durationWeeks: 12, objectives: '' });
  const [weekForm, setWeekForm] = useState({
    weekNumber: 1,
    title: '',
    theme: '',
    centralQuestion: '',
    primaryOutcome: '',
    objectivesText: '',
    competenciesText: '',
    visibleSectionKeys: [
      SectionKey.WEEK_OVERVIEW,
      SectionKey.LEARN,
      SectionKey.PRACTISE,
      SectionKey.REVIEW,
    ] as SectionKey[],
  });
  const [blockForm, setBlockForm] = useState({
    sectionKey: SectionKey.LEARN as SectionKey,
    moduleId: '',
    blockType: BlockType.TEXT_LESSON as BlockType,
    title: '',
    subtitle: '',
    summary: '',
    body: '',
    resourceUrl: '',
    promptText: '',
    takeawaysText: '',
    estimatedMinutes: 15,
    required: true,
    downloadAllowed: false,
    videoCompletionPercent: 90,
  });
  const [cohortForm, setCohortForm] = useState({
    code: '',
    name: '',
    programmeId: '',
    versionId: '',
    startDate: '2027-01-11',
    endDate: '2027-04-04',
    capacity: 60,
  });
  const [enrollUserId, setEnrollUserId] = useState('');
  const [enrollRole, setEnrollRole] = useState<CohortMembership['roleInCohort']>('student');

  const selectedProgramme = useMemo(
    () => programmes.find((p) => p.id === selectedProgId) ?? null,
    [programmes, selectedProgId],
  );
  const selectedVersion = useMemo(
    () => versions.find((v) => v.id === selectedVersionId) ?? null,
    [versions, selectedVersionId],
  );
  const selectedWeek = useMemo(
    () => weeks.find((w) => w.id === selectedWeekId) ?? null,
    [weeks, selectedWeekId],
  );
  const selectedWeekModules = useMemo(() => resolveWeekModules(selectedWeek), [selectedWeek]);
  const [moduleDrafts, setModuleDrafts] = useState<WeekModule[]>([]);
  const [showModulesEditor, setShowModulesEditor] = useState(false);

  useEffect(() => {
    setModuleDrafts(resolveWeekModules(selectedWeek));
  }, [selectedWeek]);
  const selectedCohort = useMemo(
    () => cohorts.find((c) => c.id === selectedCohortId) ?? null,
    [cohorts, selectedCohortId],
  );
  const [cohortCreateVersions, setCohortCreateVersions] = useState<ProgrammeVersion[]>([]);
  const [cohortEditForm, setCohortEditForm] = useState({
    name: '',
    startDate: '',
    endDate: '',
    capacity: 60,
    status: 'active' as Cohort['status'],
  });
  const [weekScheduleDrafts, setWeekScheduleDrafts] = useState<Record<string, { releaseAt: string; dueAt: string }>>({});

  useEffect(() => {
    if (!selectedCohort) return;
    setCohortEditForm({
      name: selectedCohort.name,
      startDate: selectedCohort.startDate,
      endDate: selectedCohort.endDate,
      capacity: selectedCohort.capacity ?? 60,
      status: selectedCohort.status,
    });
  }, [selectedCohort]);

  useEffect(() => {
    const targetProgId = cohortForm.programmeId || selectedProgId;
    if (!targetProgId) {
      setCohortCreateVersions([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const vers = await listProgrammeVersions(targetProgId);
        if (cancelled) return;
        const published = vers.filter((v) => v.status === 'published');
        setCohortCreateVersions(published.length > 0 ? published : vers);
      } catch {
        if (!cancelled) setCohortCreateVersions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cohortForm.programmeId, selectedProgId]);

  const cohortsForSelectedVersion = useMemo(
    () => cohorts.filter((c) => c.programmeId === selectedProgId && c.versionId === selectedVersionId),
    [cohorts, selectedProgId, selectedVersionId],
  );

  const showNotice = (msg: string) => {
    setNoticeMsg(msg);
    setErrorMsg(null);
  };

  const formatError = (err: unknown, fallback: string) => {
    console.error(fallback, err);
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        if (parsed.error) return parsed.error;
      } catch {
        return err.message;
      }
    }
    return fallback;
  };

  const refreshAuditLogs = useCallback(async () => {
    if (!canViewAudit || tab !== 'audit') return;
    try {
      await auditPagination.refresh();
    } catch {
      // Non-fatal when audit.view is unavailable
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewAudit, tab]);

  const loadBaseData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [progs, cohs, mets, userPage] = await Promise.all([
        listProgrammes(),
        listCohorts(),
        listMetricDefinitions(),
        listUsersPaginated({ page: 1, pageSize: 100 }),
      ]);
      setProgrammes(progs);
      setCohorts(cohs);
      setMetrics(mets);
      setUsers(userPage.items);

      if (progs.length > 0 && !selectedProgId) {
        setSelectedProgId(progs[0].id);
      }
      if (cohs.length > 0 && !selectedCohortId) {
        setSelectedCohortId(cohs[0].id);
      }
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to load workspace data.'));
    } finally {
      setLoading(false);
    }
  }, [canViewAudit, selectedCohortId, selectedProgId]);

  useEffect(() => {
    void loadBaseData();
  }, [loadBaseData]);

  // Load versions when programme changes
  useEffect(() => {
    if (!selectedProgId) {
      setVersions([]);
      setSelectedVersionId('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const vers = await listProgrammeVersions(selectedProgId);
        if (cancelled) return;
        setVersions(vers);
        if (vers.length > 0) {
          setSelectedVersionId((prev) => (vers.some((v) => v.id === prev) ? prev : vers[0].id));
        } else {
          setSelectedVersionId('');
        }
      } catch (err) {
        if (!cancelled) setErrorMsg(formatError(err, 'Failed to load programme versions.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProgId]);

  // Load weeks when version changes
  useEffect(() => {
    if (!selectedProgId || !selectedVersionId) {
      setWeeks([]);
      setSelectedWeekId('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const wks = await listWeeks(selectedProgId, selectedVersionId);
        if (cancelled) return;
        setWeeks(wks);
        setSelectedWeekId((prev) => (wks.some((w) => w.id === prev) ? prev : wks[0]?.id ?? ''));
      } catch (err) {
        if (!cancelled) setErrorMsg(formatError(err, 'Failed to load weeks.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProgId, selectedVersionId]);

  // Load blocks when week changes
  useEffect(() => {
    if (!selectedProgId || !selectedVersionId || !selectedWeekId) {
      setBlocks([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const blks = await listBlocks(selectedProgId, selectedVersionId, selectedWeekId);
        if (!cancelled) setBlocks(blks);
      } catch (err) {
        if (!cancelled) setErrorMsg(formatError(err, 'Failed to load content blocks.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProgId, selectedVersionId, selectedWeekId]);

  // Sync default publish cohort
  useEffect(() => {
    if (cohortsForSelectedVersion.length > 0) {
      setPublishCohortId((prev) =>
        cohortsForSelectedVersion.some((c) => c.id === prev) ? prev : cohortsForSelectedVersion[0].id,
      );
    } else {
      setPublishCohortId('');
    }
  }, [cohortsForSelectedVersion]);

  // Load cohort memberships & delivered weeks
  useEffect(() => {
    if (!selectedCohortId) {
      setMemberships([]);
      setDeliveredWeeks([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [mems, dwks] = await Promise.all([
          listCohortMemberships(selectedCohortId),
          listDeliveredWeeksForCohort(selectedCohortId, true),
        ]);
        if (cancelled) return;
        setMemberships(mems);
        setDeliveredWeeks(dwks);
      } catch (err) {
        if (!cancelled) setErrorMsg(formatError(err, 'Failed to load cohort details.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCohortId]);

  const handleSeedStarter = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await seedInitialProgrammeTemplate(actor.uid, actor.email);
      await loadBaseData();
      setSelectedProgId(res.programmeId);
      setSelectedVersionId(res.versionId);
      setSelectedCohortId(res.cohortId);
      showNotice('Initialized starter 12-week Academic Transformation programme, Cohort Alpha, and Metric Registry.');
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to initialize starter programme.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProgramme = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = programmeInputSchema.safeParse({
      ...progForm,
      durationWeeks: Number(progForm.durationWeeks),
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid programme fields.');
      return;
    }
    setBusy(true);
    try {
      const res = await createProgrammeWithInitialVersion({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setShowCreateProg(false);
      setProgForm({ code: '', title: '', description: '', durationWeeks: 12, objectives: '' });
      await loadBaseData();
      setSelectedProgId(res.programmeId);
      setSelectedVersionId(res.versionId);
      showNotice(`Created programme "${parsed.data.title}".`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to create programme.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNewVersion = async () => {
    if (!selectedProgramme) return;
    const nextNum = Math.max(0, ...versions.map((v) => v.versionNumber)) + 1;
    setBusy(true);
    try {
      const vid = await createProgrammeVersion({
        programmeId: selectedProgramme.id,
        versionNumber: nextNum,
        label: `v${nextNum}.0`,
        notes: `Draft version created from Admin Studio.`,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const vers = await listProgrammeVersions(selectedProgramme.id);
      setVersions(vers);
      setSelectedVersionId(vid);
      showNotice(`Created version v${nextNum}.0.`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to create version.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWeek = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProgId || !selectedVersionId) return;
    const learningObjectives = weekForm.objectivesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const competencies = weekForm.competenciesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed = weekInputSchema.safeParse({
      weekNumber: Number(weekForm.weekNumber),
      title: weekForm.title,
      theme: weekForm.theme,
      centralQuestion: weekForm.centralQuestion,
      primaryOutcome: weekForm.primaryOutcome,
      visibleSectionKeys: weekForm.visibleSectionKeys,
      learningObjectives,
      competencies,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid week details.');
      return;
    }

    setBusy(true);
    try {
      const wid = await saveWeek({
        programmeId: selectedProgId,
        versionId: selectedVersionId,
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const wks = await listWeeks(selectedProgId, selectedVersionId);
      setWeeks(wks);
      setSelectedWeekId(wid);
      setShowCreateWeek(false);
      setWeekForm({
        weekNumber: wks.length + 1,
        title: '',
        theme: '',
        centralQuestion: '',
        primaryOutcome: '',
        objectivesText: '',
        competenciesText: '',
        visibleSectionKeys: [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN, SectionKey.PRACTISE, SectionKey.REVIEW],
      });
      showNotice(`Added Week ${parsed.data.weekNumber}: "${parsed.data.title}".`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to save week.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWeekModules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWeek || !selectedProgId || !selectedVersionId) return;
    if (moduleDrafts.some((m) => m.title.trim().length < 2)) {
      setErrorMsg('Every module must have a title of at least 2 characters.');
      return;
    }
    setBusy(true);
    try {
      await saveWeek({
        weekId: selectedWeek.id,
        programmeId: selectedProgId,
        versionId: selectedVersionId,
        weekNumber: selectedWeek.weekNumber,
        title: selectedWeek.title,
        theme: selectedWeek.theme,
        centralQuestion: selectedWeek.centralQuestion,
        programmeStage: selectedWeek.programmeStage,
        primaryOutcome: selectedWeek.primaryOutcome,
        description: selectedWeek.description,
        whyItMatters: selectedWeek.whyItMatters,
        estimatedMinutes: selectedWeek.estimatedMinutes,
        visibleSectionKeys: selectedWeek.visibleSectionKeys,
        learningObjectives: selectedWeek.learningObjectives,
        competencies: selectedWeek.competencies,
        modules: moduleDrafts.map((m, i) => ({ ...m, orderIndex: i + 1, title: m.title.trim() })),
        previousWeekHint: selectedWeek.previousWeekHint,
        nextWeekHint: selectedWeek.nextWeekHint,
        status: selectedWeek.status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const wks = await listWeeks(selectedProgId, selectedVersionId);
      setWeeks(wks);
      setShowModulesEditor(false);
      showNotice(`Saved ${moduleDrafts.length} learning modules for Week ${selectedWeek.weekNumber}.`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to save weekly modules.'));
    } finally {
      setBusy(false);
    }
  };

  const openNewBlockForm = () => {
    setEditingBlock(null);
    setBlockForm({
      sectionKey: SectionKey.LEARN,
      moduleId: '',
      blockType: BlockType.TEXT_LESSON,
      title: '',
      subtitle: '',
      summary: '',
      body: '',
      resourceUrl: '',
      promptText: '',
      takeawaysText: '',
      estimatedMinutes: 15,
      required: true,
      downloadAllowed: false,
      videoCompletionPercent: 90,
    });
    setShowBlockForm(true);
  };

  const openEditBlockForm = (block: ContentBlock) => {
    setEditingBlock(block);
    setBlockForm({
      sectionKey: block.sectionKey,
      moduleId: block.moduleId ?? '',
      blockType: block.blockType,
      title: block.title,
      subtitle: block.subtitle ?? '',
      summary: block.summary ?? '',
      body: block.body ?? '',
      resourceUrl: block.resourceUrl ?? '',
      promptText: block.promptText ?? '',
      takeawaysText: (block.keyTakeaways ?? []).join('\n'),
      estimatedMinutes: block.estimatedMinutes ?? 0,
      required: block.required,
      downloadAllowed: block.downloadAllowed,
      videoCompletionPercent: block.videoCompletionPercent ?? 90,
    });
    setShowBlockForm(true);
  };

  const handleSaveBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProgId || !selectedVersionId || !selectedWeekId) return;

    const keyTakeaways = blockForm.takeawaysText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed = contentBlockInputSchema.safeParse({
      sectionKey: blockForm.sectionKey,
      moduleId: blockForm.moduleId.trim() || undefined,
      blockType: blockForm.blockType,
      title: blockForm.title,
      subtitle: blockForm.subtitle,
      summary: blockForm.summary,
      body: blockForm.body,
      resourceUrl: blockForm.resourceUrl.trim(),
      promptText: blockForm.promptText,
      keyTakeaways,
      estimatedMinutes: Number(blockForm.estimatedMinutes) || 0,
      required: blockForm.required,
      downloadAllowed: blockForm.downloadAllowed,
      videoCompletionPercent:
        blockForm.blockType === BlockType.VIDEO
          ? Math.max(10, Math.min(100, Math.round(Number(blockForm.videoCompletionPercent) || 90)))
          : undefined,
    });

    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid content block.');
      return;
    }

    setBusy(true);
    try {
      if (editingBlock) {
        const newVer = await updateContentBlockWithRevision({
          existing: editingBlock,
          updates: parsed.data,
          actorUid: actor.uid,
          actorEmail: actor.email,
        });
        showNotice(`Updated "${parsed.data.title}" to v${newVer}. Prior version archived.`);
      } else {
        await createContentBlock({
          programmeId: selectedProgId,
          versionId: selectedVersionId,
          weekId: selectedWeekId,
          orderIndex: blocks.length,
          ...parsed.data,
          actorUid: actor.uid,
        });
        showNotice(`Added content block "${parsed.data.title}".`);
      }
      const updated = await listBlocks(selectedProgId, selectedVersionId, selectedWeekId);
      setBlocks(updated);
      setShowBlockForm(false);
      setEditingBlock(null);
      await refreshAuditLogs();
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to save content block.'));
    } finally {
      setBusy(false);
    }
  };

  const handleMoveBlock = async (blockId: string, direction: 'up' | 'down') => {
    if (!selectedProgId || !selectedVersionId || !selectedWeekId) return;
    const reordered = reorderByDirection(blocks, blockId, direction);
    setBlocks(reordered);
    try {
      await reorderBlocksBatch(
        selectedProgId,
        selectedVersionId,
        selectedWeekId,
        reordered.map((b) => ({ id: b.id, orderIndex: b.orderIndex })),
        actor.uid,
      );
      showNotice('Updated block order.');
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to reorder blocks.'));
      const reloaded = await listBlocks(selectedProgId, selectedVersionId, selectedWeekId);
      setBlocks(reloaded);
    }
  };

  const handleDeleteBlock = async (block: ContentBlock) => {
    if (!selectedProgId || !selectedVersionId || !selectedWeekId) return;
    setBusy(true);
    try {
      await deleteContentBlock(selectedProgId, selectedVersionId, selectedWeekId, block.id);
      setBlocks((prev) => prev.filter((b) => b.id !== block.id));
      showNotice(`Removed block "${block.title}".`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to delete block.'));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRevisions = async (block: ContentBlock) => {
    setRevisionTargetTitle(block.title);
    setRevisionsOpen(true);
    try {
      const revs = await listBlockRevisions(
        block.programmeId,
        block.versionId,
        block.weekId,
        block.id,
      );
      setRevisions(revs);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to load revision history.'));
    }
  };

  const handlePublishToCohort = async () => {
    if (!selectedWeek || !publishCohortId) return;
    const cohort = cohorts.find((c) => c.id === publishCohortId);
    if (!cohort) return;

    const releaseAtIso = new Date(`${publishReleaseDate}T00:00:00.000Z`).toISOString();
    setBusy(true);
    setPublishGateReasons([]);
    try {
      const gate = await publishWeekToCohort({
        cohort,
        week: selectedWeek,
        blocks,
        mandatorySectionKeys: selectedVersion?.mandatorySectionKeys ?? [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
        releaseAtIso,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      if (!gate.allowed) {
        setPublishGateReasons(gate.reasons);
        setErrorMsg('Publishing blocked until mandatory requirements are completed.');
        return;
      }
      const [wks, blks] = await Promise.all([
        listWeeks(selectedProgId, selectedVersionId),
        listBlocks(selectedProgId, selectedVersionId, selectedWeek.id),
      ]);
      setWeeks(wks);
      setBlocks(blks);
      await refreshAuditLogs();
      if (selectedCohortId === cohort.id) {
        setDeliveredWeeks(await listDeliveredWeeksForCohort(cohort.id, true));
      }
      showNotice(`Published Week ${selectedWeek.weekNumber} to "${cohort.name}" (release ${publishReleaseDate}).`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to publish week.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    const progId = cohortForm.programmeId || selectedProgId;
    const prog = programmes.find((p) => p.id === progId);
    const verId = cohortForm.versionId || cohortCreateVersions[0]?.id || prog?.activeVersionId || selectedVersionId;

    const parsed = cohortInputSchema.safeParse({
      code: cohortForm.code,
      name: cohortForm.name,
      programmeId: progId,
      versionId: verId,
      startDate: cohortForm.startDate,
      endDate: cohortForm.endDate,
      capacity: Number(cohortForm.capacity) || 60,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid cohort details.');
      return;
    }

    setBusy(true);
    try {
      const cid = await createCohort({
        ...parsed.data,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const updated = await listCohorts();
      setCohorts(updated);
      setSelectedCohortId(cid);
      setCohortForm({ code: '', name: '', programmeId: '', versionId: '', startDate: '2027-01-11', endDate: '2027-04-04', capacity: 60 });
      showNotice(`Created cohort "${parsed.data.name}".`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to create cohort.'));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohort) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateCohort({
        cohortId: selectedCohort.id,
        name: cohortEditForm.name,
        startDate: cohortEditForm.startDate,
        endDate: cohortEditForm.endDate,
        capacity: Number(cohortEditForm.capacity) || 60,
        status: cohortEditForm.status,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      const updated = await listCohorts();
      setCohorts(updated);
      await refreshAuditLogs();
      showNotice(`Updated cohort "${cohortEditForm.name}" (${cohortEditForm.status}).`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to update cohort settings.'));
    } finally {
      setBusy(false);
    }
  };

  const handleEnrollUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohort || !enrollUserId) return;
    const targetUser = users.find((u) => u.uid === enrollUserId);
    const prog = programmes.find((p) => p.id === selectedCohort.programmeId);
    if (!targetUser) return;

    setBusy(true);
    try {
      await enrollUserInCohort({
        cohort: selectedCohort,
        programmeTitle: prog?.title ?? selectedCohort.programmeId,
        userId: targetUser.uid,
        displayName: targetUser.displayName,
        roleInCohort: enrollRole,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setMemberships(await listCohortMemberships(selectedCohort.id));
      await refreshAuditLogs();
      showNotice(`Enrolled ${targetUser.displayName} into "${selectedCohort.name}".`);
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to enroll user.'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRelease = async (week: DeliveredWeek) => {
    setBusy(true);
    try {
      await toggleDeliveredWeekRelease({
        cohortId: week.cohortId,
        weekId: week.weekId,
        isReleased: !week.isReleased,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setDeliveredWeeks(await listDeliveredWeeksForCohort(week.cohortId, true));
      await refreshAuditLogs();
      showNotice(
        !week.isReleased
          ? `Released Week ${week.weekNumber} to cohort.`
          : `Unpublished Week ${week.weekNumber} from student access.`,
      );
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to update week release state.'));
    } finally {
      setBusy(false);
    }
  };

  const handleInitMetrics = async () => {
    setBusy(true);
    try {
      await initializeMetricRegistry(actor.uid, actor.email);
      setMetrics(await listMetricDefinitions());
      await refreshAuditLogs();
      showNotice('Initialized Metric Registry with unconfigured definitions (no formulas invented).');
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to initialize Metric Registry.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncOfficialMetrics = async () => {
    setBusy(true);
    try {
      const res = await syncOfficialMetricFrameworkV1(actor.uid, actor.email);
      setMetrics(await listMetricDefinitions());
      await refreshAuditLogs();
      showNotice(
        `Official Metric Framework ${METRIC_FRAMEWORK_VERSION} synced: ${res.created} created, ${res.updated} upgraded, ${res.skippedApprovedOrCurrent} preserved.`,
      );
    } catch (err) {
      setErrorMsg(formatError(err, 'Failed to sync Official Metric Framework v1.0.'));
    } finally {
      setBusy(false);
    }
  };

  const liveGatePreview = useMemo(() => {
    if (!selectedWeek) return null;
    return checkWeekPublishGate(
      selectedWeek,
      blocks,
      selectedVersion?.mandatorySectionKeys ?? [SectionKey.WEEK_OVERVIEW, SectionKey.LEARN],
    );
  }, [blocks, selectedVersion, selectedWeek]);

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 sm:py-8 grid lg:grid-cols-[248px_1fr] gap-6 lg:gap-8">
      {/* Sidebar navigation (desktop vertical card, mobile horizontal scroll) */}
      <aside className="lg:sticky lg:top-20 self-start">
        <div className="fc-card p-3 sm:p-4 space-y-3">
          <div className="px-2 pb-2.5 border-b border-[var(--fc-border)] hidden lg:block">
            <p className="text-xs font-semibold tracking-wide" style={{ color: 'var(--fc-gold-ink)' }}>
              {isSuperAdmin ? 'Programme Studio' : 'Administrator Studio'}
            </p>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">Academic Operations</p>
          </div>
          <nav
            aria-label="Administrator navigation"
            className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0"
          >
            {visibleTabs.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={`admin-tab-${item.id}`}
                  onClick={() => setTab(item.id)}
                  className="text-left px-3 py-2 text-xs sm:text-[13px] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 lg:w-full font-medium"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--fc-accent)',
                          color: 'var(--fc-accent-ink)',
                        }
                      : { color: 'var(--fc-ink-secondary)' }
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block pt-4 border-t border-[var(--fc-border)] px-2">
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Signed in as</p>
            <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5 truncate">{actor.displayName}</p>
            <p className="text-xs text-[var(--fc-ink-muted)] truncate">{actor.email}</p>
          </div>
        </div>
      </aside>

      {/* Main viewport */}
      <section className="min-w-0 space-y-6">
        <AcademicBanner
          dataTour="admin-banner"
          image={FC_IMAGERY.libraryStudy}
          imageAlt="Contemporary university reading hall with warm lighting and study tables"
          kicker={isSuperAdmin ? 'Programme Studio' : 'Administrator Studio'}
          title={visibleTabs.find((t) => t.id === tab)?.label ?? 'Programme Management'}
          subtitle="Author structured curricula, manage cohorts and enrollment, configure assessments, govern academic metrics, and inspect audit records."
          compact
        />

        {errorMsg ? (
          <div className="p-4 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)] flex items-start justify-between gap-4" role="alert">
            <div>
              <p className="font-medium">{errorMsg}</p>
              {publishGateReasons.length > 0 ? (
                <ul className="mt-2 list-disc pl-5 space-y-1 text-xs">
                  {publishGateReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <button type="button" onClick={() => setErrorMsg(null)} className="text-[var(--fc-danger-ink)] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {noticeMsg ? (
          <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)] flex items-center justify-between gap-4">
            <span>{noticeMsg}</span>
            <button type="button" onClick={() => setNoticeMsg(null)} className="text-[var(--fc-forest-ink)] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 space-y-4">
            <div className="h-6 w-56 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
            <div className="h-4 w-96 bg-[var(--fc-surface-tint)] rounded animate-pulse" />
            <div className="h-32 w-full bg-[var(--fc-surface-muted)] rounded animate-pulse" />
          </div>
        ) : null}

        {!loading && visibleTabs.length === 0 ? (
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center space-y-2">
            <h2 className="text-lg font-semibold text-[var(--fc-ink)]">No operational permissions assigned</h2>
            <p className="text-sm text-[var(--fc-ink-secondary)] max-w-md mx-auto">
              Your administrator account is active, but no module permissions have been assigned yet. Ask a Super Admin to assign a permission group in the Platform Control Centre.
            </p>
          </div>
        ) : null}

        {/* TAB 1: PROGRAMMES, VERSIONS, WEEKS & BLOCKS */}
        {!loading && visibleTabs.some((t) => t.id === 'programmes') && tab === 'programmes' ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--fc-border)]">
              <div>
                <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Programmes & Curriculum</h1>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Configure programme templates, versions, reusable weekly structures, and versioned content blocks.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {programmes.length === 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSeedStarter()}
                    className="px-4 py-2 text-xs font-medium border border-[var(--fc-accent)] text-[var(--fc-accent-text)] rounded-md hover:bg-[var(--fc-accent)] hover:text-[var(--fc-accent-ink)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Initialize 12-week starter
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowCreateProg((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  New programme
                </button>
              </div>
            </div>

            {showCreateProg ? (
              <form onSubmit={(e) => void handleCreateProgramme(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">Create programme template</h2>
                <div className="grid sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Code</label>
                    <input
                      required
                      value={progForm.code}
                      onChange={(e) => setProgForm({ ...progForm, code: e.target.value })}
                      placeholder="FC-ATJ-12"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Programme title</label>
                    <input
                      required
                      value={progForm.title}
                      onChange={(e) => setProgForm({ ...progForm, title: e.target.value })}
                      placeholder="Academic Transformation Journey"
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-4 gap-4">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Description</label>
                    <input
                      required
                      value={progForm.description}
                      onChange={(e) => setProgForm({ ...progForm, description: e.target.value })}
                      placeholder="Describe the transformation objectives and structure."
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Duration (weeks)</label>
                    <input
                      type="number"
                      min={1}
                      max={104}
                      required
                      value={progForm.durationWeeks}
                      onChange={(e) => setProgForm({ ...progForm, durationWeeks: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer">
                    Save programme
                  </button>
                  <button type="button" onClick={() => setShowCreateProg(false)} className="px-4 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer">
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            {programmes.length === 0 ? (
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-10 text-center">
                <h2 className="text-lg font-semibold text-[var(--fc-ink)]">No programmes configured yet</h2>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-2 max-w-md mx-auto">
                  Create a new configurable programme template or initialize the starter 12-week Academic Transformation Journey to begin building weeks.
                </p>
                <div className="mt-5 flex justify-center gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSeedStarter()}
                    className="px-5 py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                  >
                    Initialize 12-week starter
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Selector bar */}
                <div className="grid md:grid-cols-3 gap-4 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-muted)] mb-1">Programme</label>
                    <select
                      value={selectedProgId}
                      onChange={(e) => setSelectedProgId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      {programmes.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.durationWeeks} wk)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-muted)] mb-1">Curriculum version</label>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedVersionId}
                        onChange={(e) => setSelectedVersionId(e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                      >
                        {versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label} · {STATUS_LABELS[v.status]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCreateNewVersion()}
                        className="px-3 py-2 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md hover:bg-[var(--fc-surface-muted)] whitespace-nowrap cursor-pointer"
                      >
                        + Version
                      </button>
                    </div>
                  </div>
                  <div className="flex items-end justify-between gap-2 text-xs text-[var(--fc-ink-muted)] pb-2">
                    <span className="tabular-nums">
                      Code: <strong className="font-mono text-[var(--fc-ink)]">{selectedProgramme?.code}</strong>
                    </span>
                    <span className="tabular-nums">
                      {weeks.length} / {selectedProgramme?.durationWeeks ?? 0} weeks authored
                    </span>
                  </div>
                </div>

                {/* Weeks + Block workspace */}
                <div className="grid xl:grid-cols-[260px_1fr] gap-6 items-start">
                  {/* Week list */}
                  <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Weeks</h2>
                      <button
                        type="button"
                        onClick={() => {
                          setWeekForm((prev) => ({ ...prev, weekNumber: weeks.length + 1 }));
                          setShowCreateWeek((v) => !v);
                        }}
                        className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                      >
                        + Add week
                      </button>
                    </div>

                    {weeks.length === 0 ? (
                      <p className="text-xs text-[var(--fc-ink-muted)] py-4">No weeks added to this version yet.</p>
                    ) : (
                      <div className="divide-y divide-[var(--fc-border)]">
                        {weeks.map((wk) => (
                          <button
                            key={wk.id}
                            type="button"
                            onClick={() => setSelectedWeekId(wk.id)}
                            className={`w-full text-left py-2.5 px-2 rounded-md transition-colors cursor-pointer ${
                              selectedWeekId === wk.id ? 'bg-[var(--fc-surface-tint)] text-[var(--fc-ink)]' : 'hover:bg-[#F7F9FB] text-[var(--fc-ink-secondary)]'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs text-[var(--fc-ink-muted)]">
                              <span className="font-mono tabular-nums">Week {wk.weekNumber}</span>
                              <span>{STATUS_LABELS[wk.status]}</span>
                            </div>
                            <p className="text-sm font-medium mt-0.5 truncate">{wk.title}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Right detail pane */}
                  <div className="space-y-5 min-w-0">
                    {showCreateWeek ? (
                      <form onSubmit={(e) => void handleSaveWeek(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                        <h3 className="text-base font-semibold text-[var(--fc-ink)]">Add reusable week</h3>
                        <div className="grid sm:grid-cols-4 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Week #</label>
                            <input
                              type="number"
                              min={1}
                              max={104}
                              required
                              value={weekForm.weekNumber}
                              onChange={(e) => setWeekForm({ ...weekForm, weekNumber: Number(e.target.value) })}
                              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Week title</label>
                            <input
                              required
                              value={weekForm.title}
                              onChange={(e) => setWeekForm({ ...weekForm, title: e.target.value })}
                              placeholder="Deep Focus & Retrieval Systems"
                              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                            />
                          </div>
                        </div>
                        <div className="grid sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Central question</label>
                            <input
                              value={weekForm.centralQuestion}
                              onChange={(e) => setWeekForm({ ...weekForm, centralQuestion: e.target.value })}
                              placeholder="What study behaviours improve retention?"
                              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Theme</label>
                            <input
                              value={weekForm.theme}
                              onChange={(e) => setWeekForm({ ...weekForm, theme: e.target.value })}
                              placeholder="Core execution"
                              className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Learning objectives (one per line)</label>
                          <textarea
                            rows={3}
                            required
                            value={weekForm.objectivesText}
                            onChange={(e) => setWeekForm({ ...weekForm, objectivesText: e.target.value })}
                            placeholder="Design a weekly retrieval schedule..."
                            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Competency codes (comma-separated)</label>
                          <input
                            value={weekForm.competenciesText}
                            onChange={(e) => setWeekForm({ ...weekForm, competenciesText: e.target.value })}
                            placeholder="comp_deep_work, comp_retrieval"
                            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                          />
                        </div>
                        <div>
                          <p className="text-xs font-medium text-[var(--fc-ink-secondary)] mb-2">Visible sections</p>
                          <div className="flex flex-wrap gap-3">
                            {WEEKLY_SECTIONS.map((sec) => {
                              const checked = weekForm.visibleSectionKeys.includes(sec.key);
                              return (
                                <label key={sec.key} className="inline-flex items-center gap-1.5 text-xs text-[var(--fc-ink)] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setWeekForm((prev) => ({
                                        ...prev,
                                        visibleSectionKeys: e.target.checked
                                          ? [...prev.visibleSectionKeys, sec.key]
                                          : prev.visibleSectionKeys.filter((k) => k !== sec.key),
                                      }));
                                    }}
                                  />
                                  {sec.label}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer">
                            Create week
                          </button>
                          <button type="button" onClick={() => setShowCreateWeek(false)} className="px-4 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer">
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : null}

                    {selectedWeek ? (
                      <>
                        {/* Week header + Publish control */}
                        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-5">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                                Week {selectedWeek.weekNumber} · {STATUS_LABELS[selectedWeek.status]} · {blocks.length} blocks
                              </p>
                              <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
                                {selectedWeek.title}
                              </h2>
                              {selectedWeek.centralQuestion ? (
                                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">{selectedWeek.centralQuestion}</p>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewOpen(true)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                Preview student view
                              </button>
                              <button
                                type="button"
                                onClick={openNewBlockForm}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                Add block
                              </button>
                            </div>
                          </div>

                          {/* Publish to cohort bar */}
                          <div className="pt-4 border-t border-[var(--fc-border)] flex flex-wrap items-end justify-between gap-4">
                            <div className="flex flex-wrap items-end gap-3">
                              <div>
                                <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Target cohort</label>
                                <select
                                  value={publishCohortId}
                                  onChange={(e) => setPublishCohortId(e.target.value)}
                                  className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] min-w-[210px]"
                                >
                                  {cohortsForSelectedVersion.length === 0 ? (
                                    <option value="">No cohort on this version</option>
                                  ) : (
                                    cohortsForSelectedVersion.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                      </option>
                                    ))
                                  )}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Release date (UTC)</label>
                                <input
                                  type="date"
                                  value={publishReleaseDate}
                                  onChange={(e) => setPublishReleaseDate(e.target.value)}
                                  className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] tabular-nums"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={busy || !publishCohortId}
                                onClick={() => void handlePublishToCohort()}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-[#166534] text-white rounded-md hover:bg-[#14532D] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                              >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                                Publish to cohort
                              </button>
                            </div>
                            <p className="text-xs text-[var(--fc-ink-muted)]">
                              {liveGatePreview?.allowed
                                ? 'Ready to publish — mandatory checks pass.'
                                : `${liveGatePreview?.reasons.length ?? 0} completeness check(s) remaining.`}
                            </p>
                          </div>
                        </div>

                        {/* Weekly Learning Modules (4 editable modules per week) */}
                        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
                          <div className="px-6 py-4 border-b border-[var(--fc-border)] flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Weekly learning modules (4)</h3>
                              <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                                Configure the 4 sequential modules inside Week {selectedWeek.weekNumber}. Assign blocks below and link quizzes/assessments in Activities & Assessment.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowModulesEditor((v) => !v)}
                              className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                            >
                              {showModulesEditor ? 'Close editor' : 'Edit modules'}
                            </button>
                          </div>

                          {showModulesEditor ? (
                            <form onSubmit={(e) => void handleSaveWeekModules(e)} className="p-6 space-y-4">
                              <div className="grid md:grid-cols-2 gap-4">
                                {moduleDrafts.map((mod, idx) => (
                                  <div
                                    key={mod.id}
                                    className="p-4 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-canvas)] space-y-3"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-accent-text)] tabular-nums">
                                        Module {idx + 1}
                                      </span>
                                      <span className="text-[11px] text-[var(--fc-ink-muted)] font-mono">{mod.id}</span>
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Title</label>
                                      <input
                                        required
                                        value={mod.title}
                                        onChange={(e) =>
                                          setModuleDrafts((prev) =>
                                            prev.map((m, i) => (i === idx ? { ...m, title: e.target.value } : m)),
                                          )
                                        }
                                        className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Description (optional)</label>
                                      <textarea
                                        rows={2}
                                        value={mod.description ?? ''}
                                        onChange={(e) =>
                                          setModuleDrafts((prev) =>
                                            prev.map((m, i) => (i === idx ? { ...m, description: e.target.value } : m)),
                                          )
                                        }
                                        className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                                      />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                      <div>
                                        <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Est. minutes</label>
                                        <input
                                          type="number"
                                          min={0}
                                          max={1000}
                                          value={mod.estimatedMinutes ?? 0}
                                          onChange={(e) =>
                                            setModuleDrafts((prev) =>
                                              prev.map((m, i) =>
                                                i === idx ? { ...m, estimatedMinutes: Number(e.target.value) } : m,
                                              ),
                                            )
                                          }
                                          className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-medium text-[var(--fc-ink-secondary)] mb-1">Pass mark (%)</label>
                                        <input
                                          type="number"
                                          min={0}
                                          max={100}
                                          value={mod.minPassPct ?? 60}
                                          onChange={(e) =>
                                            setModuleDrafts((prev) =>
                                              prev.map((m, i) =>
                                                i === idx ? { ...m, minPassPct: Number(e.target.value) } : m,
                                              ),
                                            )
                                          }
                                          className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-4 pt-1">
                                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--fc-ink-secondary)] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={mod.requiresAssessment}
                                          onChange={(e) =>
                                            setModuleDrafts((prev) =>
                                              prev.map((m, i) =>
                                                i === idx ? { ...m, requiresAssessment: e.target.checked } : m,
                                              ),
                                            )
                                          }
                                        />
                                        Assessment required
                                      </label>
                                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--fc-ink-secondary)] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={mod.sequentialUnlock !== false}
                                          onChange={(e) =>
                                            setModuleDrafts((prev) =>
                                              prev.map((m, i) =>
                                                i === idx ? { ...m, sequentialUnlock: e.target.checked } : m,
                                              ),
                                            )
                                          }
                                        />
                                        Sequential unlock
                                      </label>
                                    </div>
                                  </div>
                                ))}
                              </div>
                              <div className="flex items-center gap-3 pt-1">
                                <button
                                  type="submit"
                                  disabled={busy}
                                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                                >
                                  Save modules
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModuleDrafts(resolveWeekModules(selectedWeek));
                                    setShowModulesEditor(false);
                                  }}
                                  className="px-3 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              {selectedWeekModules.map((mod, idx) => {
                                const assignedCount = blocks.filter((b) => b.moduleId === mod.id).length;
                                return (
                                  <div
                                    key={mod.id}
                                    className="p-3 rounded-md border border-[var(--fc-border)] bg-[var(--fc-canvas)]"
                                  >
                                    <p className="text-[11px] font-semibold text-[var(--fc-accent-text)] tabular-nums">
                                      Module {idx + 1}
                                    </p>
                                    <p className="text-xs font-medium text-[var(--fc-ink)] mt-0.5 truncate">
                                      {mod.title}
                                    </p>
                                    <p className="text-[11px] text-[var(--fc-ink-muted)] mt-1 tabular-nums">
                                      {assignedCount} block{assignedCount === 1 ? '' : 's'} · {mod.requiresAssessment ? `Pass ≥ ${mod.minPassPct ?? 60}%` : 'No quiz gate'}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Block creation/edit form */}
                        {showBlockForm ? (
                          <form onSubmit={(e) => void handleSaveBlock(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                            <div className="flex items-center justify-between">
                              <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                                {editingBlock ? `Edit block (creates v${editingBlock.contentVersion + 1})` : 'Add content block'}
                              </h3>
                              <button type="button" onClick={() => setShowBlockForm(false)} className="text-[var(--fc-ink-muted)] cursor-pointer">
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Learning module</label>
                                <select
                                  value={blockForm.moduleId}
                                  onChange={(e) => setBlockForm({ ...blockForm, moduleId: e.target.value })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                                >
                                  <option value="">Week-level / unassigned</option>
                                  {selectedWeekModules.map((m, i) => (
                                    <option key={m.id} value={m.id}>
                                      Module {i + 1}: {m.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Section</label>
                                <select
                                  value={blockForm.sectionKey}
                                  onChange={(e) => setBlockForm({ ...blockForm, sectionKey: e.target.value as SectionKey })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                                >
                                  {WEEKLY_SECTIONS.map((s) => (
                                    <option key={s.key} value={s.key}>
                                      {s.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Block type</label>
                                <select
                                  value={blockForm.blockType}
                                  onChange={(e) => setBlockForm({ ...blockForm, blockType: e.target.value as BlockType })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                                >
                                  {PHASE1_ENABLED_BLOCK_TYPES.map((t) => (
                                    <option key={t} value={t}>
                                      {BLOCK_TYPE_LABELS[t]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Est. minutes</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={1000}
                                  value={blockForm.estimatedMinutes}
                                  onChange={(e) => setBlockForm({ ...blockForm, estimatedMinutes: Number(e.target.value) })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                                />
                              </div>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-4">
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Title</label>
                                <input
                                  required
                                  value={blockForm.title}
                                  onChange={(e) => setBlockForm({ ...blockForm, title: e.target.value })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Subtitle (optional)</label>
                                <input
                                  value={blockForm.subtitle}
                                  onChange={(e) => setBlockForm({ ...blockForm, subtitle: e.target.value })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Summary</label>
                              <input
                                value={blockForm.summary}
                                onChange={(e) => setBlockForm({ ...blockForm, summary: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                              />
                            </div>
                            {blockForm.blockType === BlockType.TEXT_LESSON ? (
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Lesson body</label>
                                <textarea
                                  rows={5}
                                  value={blockForm.body}
                                  onChange={(e) => setBlockForm({ ...blockForm, body: e.target.value })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                                />
                              </div>
                            ) : null}
                            {blockForm.blockType === BlockType.VIDEO ? (
                              <div className="space-y-4">
                                <VideoUploadField
                                  resourceUrl={blockForm.resourceUrl}
                                  videoTitle={blockForm.title}
                                  onChangeUrl={(nextUrl) =>
                                    setBlockForm((prev) => ({ ...prev, resourceUrl: nextUrl }))
                                  }
                                  disabled={busy}
                                />
                                <div className="grid sm:grid-cols-2 gap-4 items-center">
                                  <div>
                                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                                      Video completion threshold (%)
                                    </label>
                                    <input
                                      type="number"
                                      min={10}
                                      max={100}
                                      value={blockForm.videoCompletionPercent}
                                      onChange={(e) =>
                                        setBlockForm((prev) => ({
                                          ...prev,
                                          videoCompletionPercent: Number(e.target.value),
                                        }))
                                      }
                                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                                    />
                                  </div>
                                  <p className="text-[11px] text-[var(--fc-ink-muted)] leading-relaxed">
                                    Students must reach this percentage to mark the video watched as engagement evidence. Watching a video never automatically grants Demonstrated mastery.
                                  </p>
                                </div>
                              </div>
                            ) : null}
                            {(blockForm.blockType === BlockType.DOCUMENT_RESOURCE ||
                              blockForm.blockType === BlockType.LINK_EMBED) ? (
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                                  Approved resource URL (https://)
                                </label>
                                <input
                                  type="url"
                                  value={blockForm.resourceUrl}
                                  onChange={(e) => setBlockForm({ ...blockForm, resourceUrl: e.target.value })}
                                  placeholder="https://..."
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                                />
                              </div>
                            ) : null}
                            {blockForm.blockType === BlockType.REFLECTION ? (
                              <div>
                                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Reflection prompt</label>
                                <textarea
                                  rows={3}
                                  value={blockForm.promptText}
                                  onChange={(e) => setBlockForm({ ...blockForm, promptText: e.target.value })}
                                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                                />
                              </div>
                            ) : null}
                            <div>
                              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Key takeaways (one per line, optional)</label>
                              <textarea
                                rows={2}
                                value={blockForm.takeawaysText}
                                onChange={(e) => setBlockForm({ ...blockForm, takeawaysText: e.target.value })}
                                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-6 text-xs text-[var(--fc-ink)]">
                              <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={blockForm.required}
                                  onChange={(e) => setBlockForm({ ...blockForm, required: e.target.checked })}
                                />
                                Required item
                              </label>
                              <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={blockForm.downloadAllowed}
                                  onChange={(e) => setBlockForm({ ...blockForm, downloadAllowed: e.target.checked })}
                                />
                                Permit download
                              </label>
                            </div>
                            <div className="flex items-center gap-3">
                              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer">
                                {editingBlock ? 'Save new revision' : 'Add block'}
                              </button>
                              <button type="button" onClick={() => setShowBlockForm(false)} className="px-4 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer">
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : null}

                        {/* Ordered Content Block Table */}
                        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
                          <div className="px-6 py-4 border-b border-[var(--fc-border)] flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Content blocks</h3>
                            <span className="text-xs text-[var(--fc-ink-muted)] tabular-nums">{blocks.length} total</span>
                          </div>
                          {blocks.length === 0 ? (
                            <p className="px-6 py-8 text-sm text-[var(--fc-ink-muted)] text-center">
                              No content blocks in this week yet. Add a lesson, video, resource, link, or reflection.
                            </p>
                          ) : (
                            <div className="divide-y divide-[var(--fc-border)]">
                              {blocks.map((blk, idx) => (
                                <div key={blk.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[var(--fc-surface-muted)]">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--fc-ink-muted)]">
                                      {blk.moduleId ? (
                                        <>
                                          <span className="font-medium text-[var(--fc-accent-text)]">
                                            {selectedWeekModules.find((m) => m.id === blk.moduleId)?.title ?? blk.moduleId}
                                          </span>
                                          <span aria-hidden="true">·</span>
                                        </>
                                      ) : null}
                                      <span>{SECTION_LABELS[blk.sectionKey]}</span>
                                      <span aria-hidden="true">·</span>
                                      <span>{BLOCK_TYPE_LABELS[blk.blockType]}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono tabular-nums">v{blk.contentVersion}</span>
                                      <span aria-hidden="true">·</span>
                                      <span>{STATUS_LABELS[blk.status]}</span>
                                      {blk.blockType === BlockType.VIDEO ? (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className={isPlatformVideoPath(blk.resourceUrl) ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-ink-secondary)]'}>
                                            {isPlatformVideoPath(blk.resourceUrl)
                                              ? 'Uploaded video'
                                              : blk.resourceUrl
                                                ? 'External video'
                                                : 'No video attached'}
                                            {blk.videoCompletionPercent ? ` (${blk.videoCompletionPercent}% rule)` : ''}
                                          </span>
                                        </>
                                      ) : null}
                                    </div>
                                    <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5 truncate">{blk.title}</p>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => void handleMoveBlock(blk.id, 'up')}
                                      title="Move up"
                                      className="p-1.5 text-[var(--fc-ink-secondary)] border border-[var(--fc-border)] rounded hover:bg-[var(--fc-surface-muted)] disabled:opacity-30 cursor-pointer"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === blocks.length - 1}
                                      onClick={() => void handleMoveBlock(blk.id, 'down')}
                                      title="Move down"
                                      className="p-1.5 text-[var(--fc-ink-secondary)] border border-[var(--fc-border)] rounded hover:bg-[var(--fc-surface-muted)] disabled:opacity-30 cursor-pointer"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleOpenRevisions(blk)}
                                      title="Version history"
                                      className="p-1.5 text-[var(--fc-ink-secondary)] border border-[var(--fc-border)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                    >
                                      <History className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditBlockForm(blk)}
                                      className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleDeleteBlock(blk)}
                                      title="Delete block"
                                      className="p-1.5 text-[var(--fc-danger-ink)] border border-[var(--fc-danger-border)] rounded hover:bg-[var(--fc-danger-bg)] cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : null}

        {/* TAB 2: COHORTS & ENROLLMENTS */}
        {!loading && tab === 'cohorts' ? (
          <div className="space-y-6">
            <div className="pb-4 border-b border-[var(--fc-border)]">
              <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Cohorts & Access</h1>
              <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                Each cohort binds to a programme version with isolated schedules, releases, and enrollments.
              </p>
            </div>

            <form onSubmit={(e) => void handleCreateCohort(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">Create cohort delivery</h2>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Code</label>
                  <input
                    required
                    value={cohortForm.code}
                    onChange={(e) => setCohortForm({ ...cohortForm, code: e.target.value })}
                    placeholder="2027-BETA"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Cohort name</label>
                  <input
                    required
                    value={cohortForm.name}
                    onChange={(e) => setCohortForm({ ...cohortForm, name: e.target.value })}
                    placeholder="Cohort Beta — Summer 2027"
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="sm:col-span-2 lg:col-span-1">
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Programme</label>
                  <select
                    value={cohortForm.programmeId || selectedProgId}
                    onChange={(e) => setCohortForm({ ...cohortForm, programmeId: e.target.value, versionId: '' })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  >
                    {programmes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Published version</label>
                  <select
                    value={cohortForm.versionId || cohortCreateVersions[0]?.id || ''}
                    onChange={(e) => setCohortForm({ ...cohortForm, versionId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                  >
                    {cohortCreateVersions.length === 0 ? (
                      <option value="">No versions yet</option>
                    ) : (
                      cohortCreateVersions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} ({v.status})
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Start date</label>
                  <input
                    type="date"
                    required
                    value={cohortForm.startDate}
                    onChange={(e) => setCohortForm({ ...cohortForm, startDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">End date</label>
                  <input
                    type="date"
                    required
                    value={cohortForm.endDate}
                    onChange={(e) => setCohortForm({ ...cohortForm, endDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Capacity</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={cohortForm.capacity}
                    onChange={(e) => setCohortForm({ ...cohortForm, capacity: Number(e.target.value) || 60 })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || programmes.length === 0}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
              >
                Create cohort
              </button>
            </form>

            {cohorts.length === 0 ? (
              <p className="text-sm text-[var(--fc-ink-muted)]">No cohorts created yet.</p>
            ) : (
              <div className="grid xl:grid-cols-[280px_1fr] gap-6 items-start">
                <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
                  {cohorts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCohortId(c.id)}
                      className={`w-full text-left px-4 py-3.5 cursor-pointer transition-colors ${
                        selectedCohortId === c.id ? 'bg-[var(--fc-surface-tint)]' : 'hover:bg-[var(--fc-surface-muted)]'
                      }`}
                    >
                      <p className="text-xs font-mono text-[var(--fc-ink-muted)]">{c.code}</p>
                      <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">{c.name}</p>
                      <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 tabular-nums">
                        {c.startDate} to {c.endDate}
                      </p>
                    </button>
                  ))}
                </div>

                {selectedCohort ? (
                  <div className="space-y-6">
                    {/* Cohort Settings, Pinned Version & Delivery Summary */}
                    <form
                      onSubmit={(e) => void handleUpdateCohort(e)}
                      className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-semibold text-[var(--fc-ink)]">{selectedCohort.name}</h3>
                          <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5 font-mono">
                            Pinned to {selectedCohort.programmeId} · {selectedCohort.versionId} (immutable)
                          </p>
                        </div>
                        <span className="text-xs font-medium text-[var(--fc-ink-secondary)] tabular-nums">
                          {memberships.filter((m) => m.roleInCohort === 'student' && m.status === 'active').length}
                          {selectedCohort.capacity ? `/${selectedCohort.capacity}` : ''} students ·{' '}
                          {memberships.filter((m) => m.roleInCohort === 'coach' && m.status === 'active').length} coach ·{' '}
                          {deliveredWeeks.filter((w) => w.isReleased).length}/{deliveredWeeks.length} weeks released
                        </span>
                      </div>
                      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        <div className="lg:col-span-2">
                          <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Display name</label>
                          <input
                            required
                            value={cohortEditForm.name}
                            onChange={(e) => setCohortEditForm({ ...cohortEditForm, name: e.target.value })}
                            className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Start</label>
                          <input
                            type="date"
                            required
                            value={cohortEditForm.startDate}
                            onChange={(e) => setCohortEditForm({ ...cohortEditForm, startDate: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">End</label>
                          <input
                            type="date"
                            required
                            value={cohortEditForm.endDate}
                            onChange={(e) => setCohortEditForm({ ...cohortEditForm, endDate: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Status</label>
                          <select
                            value={cohortEditForm.status}
                            onChange={(e) => setCohortEditForm({ ...cohortEditForm, status: e.target.value as Cohort['status'] })}
                            className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                          >
                            <option value="scheduled">Scheduled</option>
                            <option value="active">Active</option>
                            <option value="completed">Completed</option>
                            <option value="archived">Archived</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 text-xs text-[var(--fc-ink-muted)]">
                          Capacity
                          <input
                            type="number"
                            min={1}
                            max={5000}
                            value={cohortEditForm.capacity}
                            onChange={(e) => setCohortEditForm({ ...cohortEditForm, capacity: Number(e.target.value) || 60 })}
                            className="w-20 px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] disabled:opacity-50 cursor-pointer"
                        >
                          Save cohort settings
                        </button>
                      </div>
                    </form>

                    {/* Enrollment */}
                    <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
                      <h3 className="text-base font-semibold text-[var(--fc-ink)]">
                        Enroll user in {selectedCohort.name}
                      </h3>
                      <form onSubmit={(e) => void handleEnrollUser(e)} className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[220px]">
                          <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Registered user</label>
                          <select
                            required
                            value={enrollUserId}
                            onChange={(e) => setEnrollUserId(e.target.value)}
                            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                          >
                            <option value="">Select a user...</option>
                            {users.map((u) => (
                              <option key={u.uid} value={u.uid}>
                                {u.displayName} ({u.email})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Cohort role</label>
                          <select
                            value={enrollRole}
                            onChange={(e) => setEnrollRole(e.target.value as CohortMembership['roleInCohort'])}
                            className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                          >
                            <option value="student">Student</option>
                            <option value="facilitator">Facilitator</option>
                            <option value="coach">Academic Coach</option>
                            <option value="assessor">Assessor</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={busy || !enrollUserId}
                          className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          Enroll
                        </button>
                      </form>

                      <div className="pt-3 border-t border-[var(--fc-border)] divide-y divide-[var(--fc-border)]">
                        {memberships.length === 0 ? (
                          <p className="text-xs text-[var(--fc-ink-muted)] py-2">No members enrolled in this cohort yet.</p>
                        ) : (
                          memberships.map((m) => (
                            <div key={m.id} className="py-2.5 flex items-center justify-between text-sm">
                              <span className="font-medium text-[var(--fc-ink)]">{m.displayName}</span>
                              <span className="text-xs text-[var(--fc-ink-muted)]">
                                {COHORT_ROLE_LABELS[m.roleInCohort] ?? m.roleInCohort} · {m.status}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Released Weeks */}
                    <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-[var(--fc-border)]">
                        <h3 className="text-base font-semibold text-[var(--fc-ink)]">Released weeks for this cohort</h3>
                      </div>
                      {deliveredWeeks.length === 0 ? (
                        <p className="px-6 py-6 text-sm text-[var(--fc-ink-muted)]">
                          No weeks published to this cohort yet. Publish from the Programmes tab.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--fc-border)]">
                          {deliveredWeeks.map((dw) => {
                            const pol = dw.progressionPolicy ?? {
                              enabled: true,
                              sequentialUnlock: true,
                              requireAllBlocks: false,
                              requireQuizPass: true,
                              minQuizPassPct: 60,
                              requireApprovedAssignment: false,
                            };
                            const savePol = async (patch: Partial<NonNullable<DeliveredWeek['progressionPolicy']>>) => {
                              setBusy(true);
                              setErrorMsg(null);
                              try {
                                const nextPol = { ...pol, ...patch };
                                await updateDeliveredWeekProgressionPolicy({
                                  cohortId: dw.cohortId,
                                  weekId: dw.weekId,
                                  progressionPolicy: nextPol,
                                  actorUid: actor.uid,
                                  actorEmail: actor.email,
                                });
                                setDeliveredWeeks(await listDeliveredWeeksForCohort(dw.cohortId, true));
                                setNoticeMsg(`Updated progression rules for Week ${dw.weekNumber}.`);
                              } catch (err) {
                                console.error('Failed to update week policy:', err);
                                setErrorMsg('Could not update week progression policy.');
                              } finally {
                                setBusy(false);
                              }
                            };

                            return (
                              <div key={dw.id} className="px-6 py-4 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-4">
                                  <div>
                                    <p className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                                      Week {dw.weekNumber} · v{dw.releaseVersion} · Release {dw.releaseAt.slice(0, 10)}
                                    </p>
                                    <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">{dw.title}</p>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <span className={`text-xs font-medium ${dw.isReleased ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-warn-ink)]'}`}>
                                      {dw.isReleased ? 'Visible to students' : 'Hidden'}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleToggleRelease(dw)}
                                      className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                    >
                                      {dw.isReleased ? 'Unpublish' : 'Release'}
                                    </button>
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--fc-border)] text-xs text-[var(--fc-ink-secondary)]">
                                  <label className="inline-flex items-center gap-1.5">
                                    <span>Release</span>
                                    <input
                                      type="date"
                                      disabled={busy}
                                      value={weekScheduleDrafts[dw.weekId]?.releaseAt ?? dw.releaseAt.slice(0, 10)}
                                      onChange={(e) =>
                                        setWeekScheduleDrafts((prev) => ({
                                          ...prev,
                                          [dw.weekId]: {
                                            releaseAt: e.target.value,
                                            dueAt: prev[dw.weekId]?.dueAt ?? (dw.dueAt ? dw.dueAt.slice(0, 10) : ''),
                                          },
                                        }))
                                      }
                                      className="px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                                    />
                                  </label>
                                  <label className="inline-flex items-center gap-1.5">
                                    <span>Due</span>
                                    <input
                                      type="date"
                                      disabled={busy}
                                      value={weekScheduleDrafts[dw.weekId]?.dueAt ?? (dw.dueAt ? dw.dueAt.slice(0, 10) : '')}
                                      onChange={(e) =>
                                        setWeekScheduleDrafts((prev) => ({
                                          ...prev,
                                          [dw.weekId]: {
                                            releaseAt: prev[dw.weekId]?.releaseAt ?? dw.releaseAt.slice(0, 10),
                                            dueAt: e.target.value,
                                          },
                                        }))
                                      }
                                      className="px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      const draft = weekScheduleDrafts[dw.weekId];
                                      const releaseIso = `${draft?.releaseAt || dw.releaseAt.slice(0, 10)}T00:00:00.000Z`;
                                      const dueIso = draft?.dueAt ? `${draft.dueAt}T23:59:59.000Z` : dw.dueAt;
                                      setBusy(true);
                                      void updateDeliveredWeekSchedule({
                                        cohortId: dw.cohortId,
                                        weekId: dw.weekId,
                                        releaseAt: releaseIso,
                                        dueAt: dueIso,
                                        actorUid: actor.uid,
                                        actorEmail: actor.email,
                                      })
                                        .then(async () => {
                                          setDeliveredWeeks(await listDeliveredWeeksForCohort(dw.cohortId, true));
                                          showNotice(`Updated release schedule for Week ${dw.weekNumber}.`);
                                        })
                                        .catch((err) => setErrorMsg(formatError(err, 'Could not update week schedule.')))
                                        .finally(() => setBusy(false));
                                    }}
                                    className="px-2.5 py-1 text-xs font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                                  >
                                    Save dates
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--fc-border)] text-xs text-[var(--fc-ink-secondary)]">
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      disabled={busy}
                                      checked={pol.sequentialUnlock}
                                      onChange={(e) => void savePol({ sequentialUnlock: e.target.checked })}
                                    />
                                    Sequential lock
                                  </label>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      disabled={busy}
                                      checked={pol.requireAllBlocks}
                                      onChange={(e) => void savePol({ requireAllBlocks: e.target.checked })}
                                    />
                                    Require blocks
                                  </label>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      disabled={busy}
                                      checked={pol.requireQuizPass}
                                      onChange={(e) => void savePol({ requireQuizPass: e.target.checked })}
                                    />
                                    Require quiz pass
                                  </label>
                                  <label className="inline-flex items-center gap-1.5">
                                    <span>Min %</span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      disabled={busy || !pol.requireQuizPass}
                                      value={pol.minQuizPassPct}
                                      onChange={(e) => {
                                        const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                        void savePol({ minQuizPassPct: val });
                                      }}
                                      className="w-16 px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded tabular-nums"
                                    />
                                  </label>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      disabled={busy}
                                      checked={pol.requireApprovedAssignment}
                                      onChange={(e) => void savePol({ requireApprovedAssignment: e.target.checked })}
                                    />
                                    Require approved assignment
                                  </label>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 2.5: ACTIVITIES & ASSESSMENT (PHASE 2) */}
        {!loading && tab === 'assessments' ? (
          <AdminAssessmentPanel actor={actor} cohorts={cohorts} />
        ) : null}

        {/* TAB 2.75: FIRST CLASS LIVE & STUDY PODS (PHASE 3 + Cross-Cohort Community) */}
        {!loading && tab === 'live_pods' ? (
          <div className="space-y-6">
            <AdminLivePodsPanel actor={actor} cohorts={cohorts} users={users} />
            <AdminCommunityPanel actor={actor} />
          </div>
        ) : null}

        {/* TAB 2.9: ACADEMIC INTELLIGENCE, INTERVENTIONS & AI AUDIT (PHASE 4) */}
        {!loading && tab === 'intelligence' ? (
          <AdminIntelligencePanel
            actor={actor}
            cohorts={cohorts}
            users={users}
            onMetricsUpdated={async () => setMetrics(await listMetricDefinitions())}
          />
        ) : null}

        {!loading && tab === 'ecosystem' ? (
          <AdminEcosystemPanel
            actor={actor}
            programmes={programmes}
            cohorts={cohorts}
            users={users}
          />
        ) : null}

        {/* TAB 3: METRIC REGISTRY (AT-13) */}
        {!loading && tab === 'metrics' ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--fc-border)]">
              <div>
                <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Metric Registry</h1>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  FIRST CLASS Official Metric Framework {METRIC_FRAMEWORK_VERSION} — versioned, configurable definitions with immutable history snapshots.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {metrics.length === 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInitMetrics()}
                    className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] text-[var(--fc-ink)] bg-[var(--fc-surface)] rounded-md cursor-pointer"
                  >
                    Register unconfigured defaults
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncOfficialMetrics()}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer"
                >
                  Sync Official Framework {METRIC_FRAMEWORK_VERSION}
                </button>
              </div>
            </div>

            {metrics.length === 0 ? (
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-8 text-center text-sm text-[var(--fc-ink-muted)]">
                No metrics registered yet. Click &ldquo;Sync Official Framework {METRIC_FRAMEWORK_VERSION}&rdquo; to register all 11 versioned metric definitions.
              </div>
            ) : (
              <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--fc-border)] bg-[var(--fc-canvas)] text-xs text-[var(--fc-ink-muted)]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Metric</th>
                      <th className="py-3 px-4 font-medium">Version</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                      <th className="py-3 px-4 font-medium">Validation</th>
                      <th className="py-3 px-4 font-medium">Weights</th>
                      <th className="py-3 px-4 font-medium">Student-facing label</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--fc-border)]">
                    {metrics.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-[var(--fc-ink)]">{m.name}</div>
                          <div className="text-[11px] text-[var(--fc-ink-muted)]">{m.category} · {m.ownerRole}</div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-[var(--fc-ink-muted)] whitespace-nowrap">
                          v{m.version ?? 1}{m.versionTag ? ` (${m.versionTag})` : ''}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[var(--fc-warn-ink)] whitespace-nowrap">
                          {m.status === 'not_configured'
                            ? 'Not configured'
                            : m.status === 'draft_review'
                              ? 'Draft review'
                              : 'Approved'}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[var(--fc-ink-secondary)] whitespace-nowrap">
                          {m.validationStatus ? m.validationStatus.replace(/_/g, ' ') : 'Unvalidated'}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[var(--fc-ink-secondary)] whitespace-nowrap">
                          {m.componentWeights && m.componentWeights.length > 0
                            ? `${m.componentWeights.length} components`
                            : 'None'}
                        </td>
                        <td className="py-3.5 px-4 text-[var(--fc-ink-secondary)] whitespace-nowrap">{m.missingDataLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 4: AUDIT TRAIL (server-side paginated) */}
        {!loading && tab === 'audit' ? (
          <div className="space-y-6">
            <div className="pb-4 border-b border-[var(--fc-border)] flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Audit Trail</h1>
                <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                  Append-only operational record of administrative, versioning, enrollment, certificate, and publishing actions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => auditPagination.refresh()}
                className="px-3 py-1.5 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-accent-text)] hover:bg-[var(--fc-surface-tint)] cursor-pointer"
              >
                Refresh logs
              </button>
            </div>

            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
              <PaginationControls
                meta={auditPagination.meta}
                loading={auditPagination.loading}
                onPageChange={auditPagination.changePage}
                onPageSizeChange={auditPagination.changePageSize}
                searchQuery={auditSearch}
                onSearchChange={setAuditSearch}
                searchPlaceholder="Filter current page by action, actor, or summary..."
                sortDirection={auditPagination.sortDirection}
                onSortDirectionChange={auditPagination.changeSortDirection}
                sortLabel="Sort audit trail"
              />

              {auditPagination.error ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--fc-danger-bg)] border border-[var(--fc-danger-border)] rounded-md px-3 py-2 text-xs text-[var(--fc-danger-ink)]" role="alert">
                  <span>{auditPagination.error}</span>
                  <button
                    type="button"
                    onClick={() => auditPagination.refresh()}
                    className="font-semibold underline hover:text-[#7F1D1D] cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : null}

              <div className="divide-y divide-[var(--fc-border)]">
                {(() => {
                  const source = auditPagination.items;
                  const q = auditSearch.trim().toLowerCase();
                  const visible = q
                    ? source.filter(
                        (log) =>
                          log.summary.toLowerCase().includes(q) ||
                          log.action.toLowerCase().includes(q) ||
                          log.actorEmail.toLowerCase().includes(q) ||
                          log.entityType.toLowerCase().includes(q) ||
                          log.entityId.toLowerCase().includes(q),
                      )
                    : source;
                  if (auditPagination.loading) {
                    return <p className="py-8 text-sm text-[var(--fc-ink-muted)] text-center">Loading audit records...</p>;
                  }
                  if (visible.length === 0) {
                    return <p className="py-8 text-sm text-[var(--fc-ink-muted)] text-center">No audit events match this view.</p>;
                  }
                  return visible.map((log) => (
                    <div key={log.id} className="py-4 flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-[var(--fc-ink)]">{log.summary}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">
                          {log.actorEmail} · {log.action} · {log.entityType}
                        </p>
                      </div>
                      <span className="text-xs font-mono text-[var(--fc-ink-muted)] tabular-nums">
                        {log.entityId}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Preview Modal (AT-04) */}
      {previewOpen && selectedWeek ? (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-[var(--fc-surface)] border-b border-[var(--fc-border)] flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--fc-ink-muted)]">Student view preview · Week {selectedWeek.weekNumber}</p>
                <h2 className="text-lg font-semibold text-[var(--fc-ink)]">{selectedWeek.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="p-2 text-[var(--fc-ink-secondary)] hover:text-[var(--fc-ink)] cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-6">
              {selectedWeekModules.map((mod, idx) => {
                const modBlocks = blocks.filter((b) => b.moduleId === mod.id);
                if (modBlocks.length === 0) return null;
                return (
                  <div key={mod.id} className="space-y-4">
                    <div className="border-b border-[var(--fc-border)] pb-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fc-accent-text)] tabular-nums">
                        Module {idx + 1}
                      </p>
                      <h3 className="text-base font-semibold text-[var(--fc-ink)]">{mod.title}</h3>
                      {mod.description ? (
                        <p className="text-xs text-[var(--fc-ink-secondary)] mt-0.5">{mod.description}</p>
                      ) : null}
                    </div>
                    {modBlocks.map((b) => (
                      <BlockRenderer
                        key={b.id}
                        isPreview
                        block={{
                          blockId: b.id,
                          blockType: b.blockType,
                          title: b.title,
                          subtitle: b.subtitle,
                          summary: b.summary,
                          body: b.body,
                          resourceUrl: b.resourceUrl,
                          promptText: b.promptText,
                          keyTakeaways: b.keyTakeaways,
                          estimatedMinutes: b.estimatedMinutes,
                          required: b.required,
                          downloadAllowed: b.downloadAllowed,
                          contentVersion: b.contentVersion,
                          videoCompletionPercent: b.videoCompletionPercent,
                        }}
                      />
                    ))}
                  </div>
                );
              })}
              {selectedWeek.visibleSectionKeys.map((secKey) => {
                const secBlocks = blocks.filter((b) => !b.moduleId && b.sectionKey === secKey);
                if (secBlocks.length === 0) return null;
                return (
                  <div key={secKey} className="space-y-4">
                    <h3 className="text-sm font-semibold text-[var(--fc-accent-text)] border-b border-[var(--fc-border)] pb-1.5">
                      {SECTION_LABELS[secKey]}
                    </h3>
                    {secBlocks.map((b) => (
                      <BlockRenderer
                        key={b.id}
                        isPreview
                        block={{
                          blockId: b.id,
                          blockType: b.blockType,
                          title: b.title,
                          subtitle: b.subtitle,
                          summary: b.summary,
                          body: b.body,
                          resourceUrl: b.resourceUrl,
                          promptText: b.promptText,
                          keyTakeaways: b.keyTakeaways,
                          estimatedMinutes: b.estimatedMinutes,
                          required: b.required,
                          downloadAllowed: b.downloadAllowed,
                          contentVersion: b.contentVersion,
                          videoCompletionPercent: b.videoCompletionPercent,
                        }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Revisions Modal (AT-15) */}
      {revisionsOpen ? (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-[var(--fc-border)] flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--fc-ink-muted)]">Immutable revision history</p>
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">{revisionTargetTitle}</h2>
              </div>
              <button
                type="button"
                onClick={() => setRevisionsOpen(false)}
                className="p-2 text-[var(--fc-ink-secondary)] cursor-pointer"
                aria-label="Close revision history"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              {revisions.length === 0 ? (
                <p className="text-sm text-[var(--fc-ink-muted)]">
                  No archived revisions yet. Editing this block automatically saves its prior version here.
                </p>
              ) : (
                revisions.map((rev) => (
                  <div key={rev.id} className="p-4 border border-[var(--fc-border)] rounded-md space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-[var(--fc-ink-muted)]">
                      <span className="font-mono tabular-nums">Archived v{rev.contentVersion}</span>
                      <span>{rev.status}</span>
                    </div>
                    <p className="text-sm font-medium text-[var(--fc-ink)]">{rev.title}</p>
                    {rev.summary ? <p className="text-xs text-[var(--fc-ink-secondary)]">{rev.summary}</p> : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
