import type {
  Agenda,
  PersonRef,
  ReferrerInput,
  UnitMatches,
  AuditGroup,
  AuditItem,
  AccountInput,
  AccountItem,
  AccountStatement,
  ApproverState,
  BooksItem,
  EntryDetail,
  EntryInput,
  EntryItem,
  EntryStatus,
  FinanceEventItem,
  MonthItem,
  BankCheck,
  BankDetail,
  BankRow,
  MonthSummary,
  ChequeDetail,
  ChequeDirection,
  ChequeInput,
  ChequeItem,
  ChequeStatus,
  ChequeSummary,
  InvoiceDetail,
  InvoiceFilter,
  InvoiceInput,
  InvoiceItem,
  SupplierDetail,
  SupplierInput,
  SupplierItem,
  CommissionInput,
  CommissionRow,
  CommissionSummary,
  CommissionView,
  DealCommission,
  DeveloperOwed,
  ExpectedCommission,
  ExpectedFilter,
  ExpectedRow,
  ReceiptInput,
  RegularDetail,
  RegularInput,
  RegularItem,
  RateInput,
  TaxRateInput,
  TaxMonth,
  TaxRates,
  TeamMemberOwed,
  TeamOwedList,
  TeamRates,
  TermsInput,
  TermsItem,
  StaffCashDetail,
  StaffCashItem,
  StaffCashSummary,
  StaffSettleInput,
  SupplierStatement,
  SupplierSummary,
  PaymentDetail,
  PaymentInput,
  PaymentItem,
  PaymentStatus,
  PaymentPlanInput,
  PaymentPlanItem,
  PlanChoices,
  TrialBalance,
  AssignableTarget,
  ChangePasswordInput,
  ProfileItem,
  CompanyItem,
  CompanyRules,
  CreateLeadInput,
  Dashboard,
  CollectionDetail,
  CollectionItem,
  CollectionSummary,
  CollectView,
  DealItem,
  DealPlanDetail,
  DealPlanInput,
  DealPlanRow,
  DealPage,
  DeveloperInput,
  DeveloperItem,
  InventorySummary,
  DuplicateCheck,
  CampaignInput,
  CampaignInsights,
  CampaignItem,
  CampaignOption,
  CampaignStatus,
  GroupCompany,
  HandoverChoice,
  HandoverPlan,
  LeadSource,
  MeetingCounts,
  MeetingWindow,
  FinanceStatus,
  LeadDetail,
  LeadEvent,
  Page,
  LeadKind,
  LeadStage,
  LeadStatus,
  LeadSummary,
  Me,
  NewPersonInput,
  NotificationItem,
  NotificationState,
  OrgTree,
  OrgUnitItem,
  OrgUnitKind,
  PerformanceRow,
  PersonItem,
  ProjectInput,
  ProjectItem,
  UnitImportResult,
  UnitImportRow,
  PropertyInput,
  MyLeadCounts,
  MyLeadFilters,
  PropertyHolderResult,
  PropertyItem,
  PropertyStatus,
  PropertyType,
  RecordActionInput,
  Role,
  EmployeeChoice,
  EmployeeCounts,
  EmployeeDetail,
  EmployeeFile,
  EmployeeInput,
  EmployeeItem,
  EmployeePaper,
  EmployeeView,
  OwnFileInput,
  SalaryInput,
  AttendanceBoard,
  AttendanceFix,
  AttendanceMonth,
  AttendanceRules,
  AttendanceSetup,
  AttendanceToday,
  CheckInput,
  DayFixInput,
  FixInput,
  Holiday,
  OwnHours,
  AdvanceInput,
  AdvanceItem,
  CommissionApprovals,
  EmployeeLeave,
  ExtraInput,
  OwnPay,
  Payroll,
  PayrollMonthItem,
  PayrollSendInput,
  PayrollSettings,
  PayrollSetup,
  LeaveInput,
  LeaveItem,
  LeaveKind,
  LeavePreview,
  LeaveToDecide,
  OwnLeave,
  WorkPlaceInput,
  CandidateDetail,
  CandidateInput,
  EmployeeMoves,
  FriendInput,
  HiringBoard,
  InterviewInput,
  OfferInput,
  OpeningDetail,
  OpeningInput,
  OwnHiring,
  Verdict,
  HeldInput,
  LeavingKind,
  LetterDetail,
  LetterInput,
  Moves,
} from '@nova/shared';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: unknown,
  ) {
    super(message);
  }
}

export interface ClientOptions {
  /** e.g. '/api' in the browser, 'https://api.example.com/api' on mobile. */
  baseUrl: string;
  /** Bearer token for the mobile app. The web app uses the session cookie instead. */
  getToken?: () => string | null | Promise<string | null>;
  fetch?: typeof fetch;
  /** 'mobile' makes sign-in return the token in the body (the app keeps it in secure storage) instead of a cookie. */
  client?: 'web' | 'mobile';
  /** Called on every 401, e.g. so the mobile app can drop a dead token and show sign in. */
  onUnauthorized?: () => void;
}

/** A file on a phone, as React Native's FormData takes it. */
export interface NativeFile {
  uri: string;
  name: string;
  type: string;
}

type Query = Record<string, string | number | boolean | undefined | null>;

/** One typed client for the web and mobile apps, so request and response shapes never drift. */
/** A form with a file beside it. Empty boxes are left out. */
function withFile(b: object, file?: File | NativeFile | null): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(b)) if (v !== null && v !== undefined && v !== '') fd.append(k, String(v));
  if (file) addFile(fd, file, file.name);
  return fd;
}
/** React Native's FormData reads { uri, name, type } and streams the file from disk. */
function addFile(fd: FormData, file: Blob | NativeFile, name?: string) {
  if (file instanceof Blob) fd.append('file', file, name);
  else fd.append('file', { ...file, name: name ?? file.name } as unknown as Blob);
}

export function createApiClient(opts: ClientOptions) {
  const f = opts.fetch ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const qs = query
      ? '?' +
        Object.entries(query)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
      : '';
    const headers: Record<string, string> = {};
    const token = await opts.getToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (opts.client === 'mobile') headers['X-Client'] = 'mobile';
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    const res = await f(opts.baseUrl + path + qs, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      if (res.status === 401) opts.onUnauthorized?.();
      const msg =
        (data && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) || res.statusText;
      throw new ApiError(res.status, msg, data);
    }
    return data as T;
  }

  return {
    auth: {
      login: (email: string, password: string) =>
        call<{ ok: true; token?: string }>('POST', '/auth/login', { email, password }),
      logout: () => call('POST', '/auth/logout'),
      me: () => call<Me>('GET', '/auth/me'),
      switchCompany: (companyId: string) => call('PUT', '/auth/company', { companyId }),
      preferences: (p: { locale?: 'en' | 'ar'; theme?: 'light' | 'dark' | 'system' }) =>
        call('PUT', '/auth/preferences', p),
      changePassword: (b: ChangePasswordInput) => call<{ ok: true }>('POST', '/auth/password', b),
    },
    profile: {
      me: () => call<ProfileItem>('GET', '/profile/me'),
      get: (userId: string) => call<ProfileItem>('GET', `/profile/${userId}`),
      updateMe: (b: { phone?: string | null }) => call<{ ok: true }>('PATCH', '/profile/me', b),
    },
    campaigns: {
      list: (q: { q?: string; status?: CampaignStatus; limit?: number; cursor?: string } = {}) =>
        call<Page<CampaignItem>>('GET', '/campaigns', undefined, q),
      /** Up to 50 names, newest first; type to narrow them. */
      options: (q: { q?: string; status?: CampaignStatus; id?: string } = {}) =>
        call<CampaignOption[]>('GET', '/campaigns/options', undefined, q),
      insights: (q: { from?: string; to?: string; channel?: LeadSource; projectId?: string }) =>
        call<CampaignInsights>('GET', '/campaigns/insights', undefined, q),
      create: (b: CampaignInput) => call<CampaignItem>('POST', '/campaigns', b),
      update: (id: string, b: Partial<CampaignInput>) => call<CampaignItem>('PATCH', `/campaigns/${id}`, b),
      remove: (id: string) => call('DELETE', `/campaigns/${id}`),
    },
    leads: {
      list: (
        q: {
          view?: 'mine' | 'myLeads' | 'waiting' | 'all' | 'callbacks' | 'meetings' | 'overdue';
          kind?: LeadKind;
          status?: LeadStatus;
          stage?: LeadStage;
          q?: string;
          teamId?: string;
          salesUnitId?: string;
          limit?: number;
          cursor?: string;
          needsAction?: boolean;
          closed?: boolean;
          open?: boolean;
          /** A campaign's id, or NONE. Refused for salesmen. */
          campaignId?: string;
          when?: MeetingWindow;
        } & MyLeadFilters,
      ) => call<Page<LeadSummary>>('GET', '/leads', undefined, q),
      counts: (f: MyLeadFilters = {}) => call<MyLeadCounts>('GET', '/leads/counts', undefined, f),
      meetingCounts: () => call<MeetingCounts>('GET', '/leads/meeting-counts'),
      /** Callbacks and meetings of one day (YYYY-MM-DD), today when none is given. */
      agenda: (day?: string) => call<Agenda>('GET', '/leads/agenda', undefined, { day }),
      /** Employees who may have referred a client. */
      referrers: (q?: string) => call<PersonRef[]>('GET', '/leads/referrers', undefined, { q }),
      setReferrer: (id: string, referrer: ReferrerInput | null) => call('POST', `/leads/${id}/referrer`, { referrer }),
      setCampaign: (id: string, campaignId: string | null) => call('POST', `/leads/${id}/campaign`, { campaignId }),
      waitingCount: () => call<{ total: number; nearLimit: number }>('GET', '/leads/waiting-count'),
      checkPhone: (phone: string) => call<DuplicateCheck>('GET', '/leads/check-phone', undefined, { phone }),
      create: (input: CreateLeadInput) =>
        call<{ id: string; existingClient: boolean }>('POST', '/leads', input),
      bulk: (rows: CreateLeadInput[]) =>
        call<Array<{ row: number; id?: string; error?: string; code?: string }>>('POST', '/leads/bulk', { rows }),
      get: (id: string) => call<LeadDetail>('GET', `/leads/${id}`),
      /** Older history: pass the lead's historyOlder, then each page's nextCursor. Each page is oldest to newest. */
      history: (id: string, cursor: string) =>
        call<Page<LeadEvent>>('GET', `/leads/${id}/history`, undefined, { cursor }),
      targets: (id: string) => call<AssignableTarget[]>('GET', `/leads/${id}/targets`),
      /** expectHolderId: who held it when the caller looked; the server answers 409 if it has moved since. */
      assign: (id: string, toUserId: string, reason?: string, expectHolderId?: string | null) =>
        call('POST', `/leads/${id}/assign`, { toUserId, reason, expectHolderId }),
      recycle: (id: string, toUserId: string, reason?: string, expectHolderId?: string | null) =>
        call('POST', `/leads/${id}/recycle`, { toUserId, reason, expectHolderId }),
      action: (id: string, input: RecordActionInput) =>
        call<{ ok: true; dealId: string | null }>('POST', `/leads/${id}/actions`, input),
    },
    attachments: {
      upload: (file: Blob | NativeFile, name: string) => {
        const fd = new FormData();
        addFile(fd, file, name);
        return call<{ id: string; fileName: string }>('POST', '/attachments', fd);
      },
      url: (id: string) => call<{ url: string }>('GET', `/attachments/${id}/url`),
    },
    collections: {
      list: (q: { view: CollectView; q?: string; limit?: number; cursor?: string }) => call<Page<CollectionItem>>('GET', '/collections', undefined, q),
      summary: () => call<CollectionSummary>('GET', '/collections/summary'),
      get: (dealId: string) => call<CollectionDetail>('GET', `/collections/${dealId}`),
      addPayment: (dealId: string, b: { paidOn: string; amount: number; proofId: string; note?: string | null }) => call<CollectionDetail>('POST', `/collections/${dealId}/payments`, b),
      removePayment: (id: string, reason: string) => call<CollectionDetail>('POST', `/collections/payments/${id}/remove`, { reason }),
      remind: (dealId: string, b: { at: string; reason: string }) => call<CollectionDetail>('POST', `/collections/${dealId}/remind`, b),
      follow: (dealId: string, percent: number) => call<CollectionDetail>('PUT', `/collections/${dealId}/follow`, { percent }),
    },
    plans: {
      forProject: (projectId: string) => call<PaymentPlanItem[]>('GET', `/inventory/projects/${projectId}/plans`),
      create: (projectId: string, b: PaymentPlanInput) => call<PaymentPlanItem>('POST', `/inventory/projects/${projectId}/plans`, b),
      update: (id: string, b: PaymentPlanInput) => call<PaymentPlanItem>('PUT', `/inventory/plans/${id}`, b),
      choices: (propertyId: string, forLead: string) => call<PlanChoices>('GET', `/inventory/properties/${propertyId}/plans`, undefined, { forLead }),
      list: (q: { todo?: boolean; limit?: number; cursor?: string } = {}) => call<Page<DealPlanRow>>('GET', '/deals/plans', undefined, q),
      ofDeal: (dealId: string) => call<DealPlanDetail>('GET', `/deals/${dealId}/plan`),
      set: (dealId: string, b: DealPlanInput) => call<DealPlanDetail>('PUT', `/deals/${dealId}/plan`, b),
      check: (dealId: string, b: { version: number; ok: boolean; note?: string }) => call<DealPlanDetail>('POST', `/deals/${dealId}/plan/check`, b),
    },
    deals: {
      /** Numbered pages: keep asOf from the first page for the rest; ask for total once per filter change. */
      list: (
        q: {
          mine?: boolean;
          status?: FinanceStatus;
          page?: number;
          limit?: number;
          asOf?: string;
          total?: boolean;
        } = {},
      ) => call<DealPage>('GET', '/deals', undefined, q),
      /** Cancelling a deal needs a reason: it goes on the client's history and to the sales team. */
      setStatus: (id: string, status: FinanceStatus, reason?: string) => call('PUT', `/deals/${id}/status`, { status, reason }),
      /** A reservation's new last day (YYYY-MM-DD). */
      extend: (id: string, b: { until: string; reason: string }) => call<{ ok: true; expiresOn: string }>('POST', `/deals/${id}/extend`, b),
    },
    performance: {
      me: () =>
        call<PerformanceRow & { teamRank: number | null; teamSize: number }>('GET', '/performance/me'),
      dashboard: (scope: 'TEAM' | 'SALES_UNIT' | 'COMPANY', id?: string) =>
        call<Dashboard>('GET', '/performance/dashboard', undefined, { scope, id }),
      group: () =>
        call<GroupCompany[]>(
          'GET',
          '/performance/group',
        ),
    },
    notifications: {
      list: (
        q: { unread?: boolean; urgent?: boolean; type?: string; limit?: number; cursor?: string } = {},
      ) => call<Page<NotificationItem> & NotificationState>('GET', '/notifications', undefined, q),
      read: (ids: string[] | 'all') =>
        call<{ ok: true } & NotificationState>('POST', '/notifications/read', { ids }),
      /** The bell or the page was opened. */
      seen: () => call<{ ok: true } & NotificationState>('POST', '/notifications/seen'),
      /** A phone's Expo push token, so this person's alerts reach it when the app is closed. */
      addDevice: (token: string, platform: 'ios' | 'android') =>
        call<{ ok: true }>('POST', '/notifications/devices', { token, platform }),
      removeDevice: (token: string) => call<{ ok: true }>('POST', '/notifications/devices/remove', { token }),
    },
    inventory: {
      developers: (q: { q?: string; limit?: number; cursor?: string } = {}) =>
        call<Page<DeveloperItem>>('GET', '/inventory/developers', undefined, q),
      createDeveloper: (b: DeveloperInput) => call<{ id: string }>('POST', '/inventory/developers', b),
      updateDeveloper: (id: string, b: Partial<DeveloperInput>) =>
        call('PATCH', `/inventory/developers/${id}`, b),
      deleteDeveloper: (id: string) => call('DELETE', `/inventory/developers/${id}`),
      summary: () => call<InventorySummary>('GET', '/inventory/summary'),
      projects: (
        q: { developerId?: string; id?: string; q?: string; limit?: number; cursor?: string } = {},
      ) => call<Page<ProjectItem>>('GET', '/inventory/projects', undefined, q),
      createProject: (b: ProjectInput) => call<{ id: string }>('POST', '/inventory/projects', b),
      updateProject: (id: string, b: Partial<ProjectInput>) => call('PATCH', `/inventory/projects/${id}`, b),
      deleteProject: (id: string) => call('DELETE', `/inventory/projects/${id}`),
      properties: (
        q: {
          developerId?: string;
          projectId?: string;
          status?: PropertyStatus;
          propertyType?: PropertyType;
          q?: string;
          forLead?: string;
          limit?: number;
          cursor?: string;
        } = {},
      ) => call<Page<PropertyItem>>('GET', '/inventory/properties', undefined, q),
      propertiesCount: (
        q: {
          developerId?: string;
          projectId?: string;
          status?: PropertyStatus;
          propertyType?: PropertyType;
          q?: string;
          forLead?: string;
        } = {},
      ) => call<{ total: number }>('GET', '/inventory/properties/count', undefined, q),
      /** Available units that suit a lead, the closest first. */
      matches: (lead: string, limit?: number) => call<UnitMatches>('GET', '/inventory/matches', undefined, { lead, limit }),
      holder: (id: string) => call<PropertyHolderResult>('GET', `/inventory/properties/${id}/holder`),
      createProperty: (b: PropertyInput) => call<{ id: string }>('POST', '/inventory/properties', b),
      updateProperty: (
        id: string,
        b: Partial<PropertyInput> & { releaseLiveDeal?: boolean; releaseReason?: string },
      ) => call('PATCH', `/inventory/properties/${id}`, b),
      importUnits: (rows: UnitImportRow[], apply: boolean) => call<UnitImportResult>('POST', '/inventory/import', { rows, apply }),
      deleteProperty: (id: string) => call('DELETE', `/inventory/properties/${id}`),
    },
    finance: {
      books: () => call<{ books: BooksItem | null }>('GET', '/finance/books'),
      start: (startMonth: string) => call<{ books: BooksItem }>('PUT', '/finance/books', { startMonth }),
      accounts: () => call<AccountItem[]>('GET', '/finance/accounts'),
      createAccount: (b: AccountInput) => call<{ id: string }>('POST', '/finance/accounts', b),
      updateAccount: (id: string, b: { nameEn?: string; nameAr?: string; code?: string; active?: boolean }) => call('PATCH', `/finance/accounts/${id}`, b),
      deleteAccount: (id: string) => call('DELETE', `/finance/accounts/${id}`),
      statement: (id: string, q: { from: string; to: string; page?: number }) => call<AccountStatement>('GET', `/finance/accounts/${id}/statement`, undefined, q),
      trialBalance: (q: { from: string; to: string }) => call<TrialBalance>('GET', '/finance/trial-balance', undefined, q),
      entries: (q: { status?: EntryStatus; q?: string; accountId?: string; limit?: number; cursor?: string } = {}) => call<Page<EntryItem>>('GET', '/finance/entries', undefined, q),
      entry: (id: string) => call<EntryDetail>('GET', `/finance/entries/${id}`),
      createEntry: (b: EntryInput) => call<{ id: string }>('POST', '/finance/entries', b),
      updateEntry: (id: string, b: EntryInput) => call('PUT', `/finance/entries/${id}`, b),
      deleteEntry: (id: string) => call('DELETE', `/finance/entries/${id}`),
      postEntry: (id: string) => call<{ number: number }>('POST', `/finance/entries/${id}/post`),
      reverseEntry: (id: string, b: { date: string; reason: string }) => call<{ id: string; number: number }>('POST', `/finance/entries/${id}/reverse`, b),
      askReversal: (id: string, reason: string) => call<{ id: string; number: number }>('POST', `/finance/entries/${id}/ask-reversal`, { reason }),
      approver: () => call<ApproverState>('GET', '/finance/approver'),
      setApprover: (userId: string) => call<ApproverState>('PUT', '/finance/approver', { userId }),
      handOver: (b: { toUserId: string; from: string; until: string }) => call<ApproverState>('POST', '/finance/approver/handover', b),
      takeBack: () => call<ApproverState>('DELETE', '/finance/approver/handover'),
      payments: (q: { status?: PaymentStatus; q?: string; limit?: number; cursor?: string } = {}) => call<Page<PaymentItem>>('GET', '/finance/payments', undefined, q),
      monthSummary: (month: string) => call<MonthSummary>('GET', '/finance/summary', undefined, { month }),
      bankChecks: (month: string) => call<BankCheck[]>('GET', '/finance/bank', undefined, { month }),
      bankCheck: (id: string, month: string) => call<BankDetail>('GET', `/finance/bank/${id}`, undefined, { month }),
      bankClosing: (id: string, month: string, closing: number) => call<BankDetail>('PUT', `/finance/bank/${id}/closing`, { month, closing }),
      setCashBox: (id: string, cashBox: boolean) => call('PUT', `/finance/bank/${id}/cash-box`, { cashBox }),
      addBankLines: (id: string, rows: BankRow[]) => call<{ added: number; skipped: number; matched: number }>('POST', `/finance/bank/${id}/lines`, { rows }),
      removeBankLine: (id: string) => call('DELETE', `/finance/bank/lines/${id}`),
      matchBank: (id: string, b: { bankIds: string[]; lineIds: string[] }) => call('POST', `/finance/bank/${id}/match`, b),
      seenAtBank: (id: string, lineIds: string[]) => call('POST', `/finance/bank/${id}/seen`, { lineIds }),
      rematchBank: (id: string) => call<{ matched: number }>('POST', `/finance/bank/${id}/rematch`),
      unmatchBank: (matchId: string) => call('POST', `/finance/bank/matches/${matchId}/undo`),
      finishBank: (id: string, month: string) => call<BankDetail>('POST', `/finance/bank/${id}/finish`, { month }),
      reopenBank: (id: string, month: string) => call<BankDetail>('POST', `/finance/bank/${id}/reopen`, { month }),
      cheques: (q: { direction?: ChequeDirection; status?: ChequeStatus; q?: string; limit?: number; cursor?: string } = {}) => call<Page<ChequeItem>>('GET', '/finance/cheques', undefined, q),
      chequeSummary: () => call<ChequeSummary>('GET', '/finance/cheques/summary'),
      cheque: (id: string) => call<ChequeDetail>('GET', `/finance/cheques/${id}`),
      addCheque: (b: ChequeInput) => call<{ id: string }>('POST', '/finance/cheques', b),
      clearCheque: (id: string, b: { date: string; bankAccountId?: string | null }) => call<ChequeDetail>('POST', `/finance/cheques/${id}/clear`, b),
      bounceCheque: (id: string, b: { date: string; reason: string }) => call<ChequeDetail>('POST', `/finance/cheques/${id}/bounce`, b),
      undoCheque: (id: string, reason: string) => call<ChequeDetail>('POST', `/finance/cheques/${id}/undo`, { reason }),
      remindCheque: (id: string, b: { at: string; reason: string }) => call<ChequeDetail>('POST', `/finance/cheques/${id}/remind`, b),
      payment: (id: string) => call<PaymentDetail>('GET', `/finance/payments/${id}`),
      createPayment: (b: PaymentInput) => call<{ id: string; number: number }>('POST', '/finance/payments', b),
      updatePayment: (id: string, b: PaymentInput) => call('PUT', `/finance/payments/${id}`, b),
      cancelPayment: (id: string) => call('POST', `/finance/payments/${id}/cancel`),
      decidePayments: (b: { items: Array<{ id: string; version: number }>; decision: 'APPROVED' | 'REJECTED'; reason?: string }) => call('POST', '/finance/payments/decide', b),
      markPaid: (id: string, b: { date: string; reference?: string | null }) => call<{ entryId: string; number: number }>('POST', `/finance/payments/${id}/paid`, b),
      regulars: () => call<RegularItem[]>('GET', '/finance/regular'),
      regular: (id: string) => call<RegularDetail>('GET', `/finance/regular/${id}`),
      addRegular: (b: RegularInput) => call<{ id: string }>('POST', '/finance/regular', b),
      updateRegular: (id: string, b: RegularInput) => call('PUT', `/finance/regular/${id}`, b),
      skipRegular: (id: string, due: string) => call<{ nextDue: string }>('POST', `/finance/regular/${id}/skip`, { due }),
      setRegularActive: (id: string, active: boolean) => call('POST', `/finance/regular/${id}/active`, { active }),
      commissions: (q: { view: CommissionView; developer?: string; q?: string; limit?: number; cursor?: string }) => call<Page<CommissionRow>>('GET', '/finance/commissions', undefined, q),
      commissionSummary: () => call<CommissionSummary>('GET', '/finance/commissions/summary'),
      commissionDevelopers: () => call<DeveloperOwed[]>('GET', '/finance/commissions/developers'),
      commissionDeal: (dealId: string) => call<DealCommission>('GET', `/finance/commissions/deals/${dealId}`),
      setCommission: (dealId: string, b: CommissionInput) => call<DealCommission>('PUT', `/finance/commissions/deals/${dealId}`, b),
      earnCommission: (partId: string, b: { date: string } | { opening: true; date: string; left: number }) => call<DealCommission>('POST', `/finance/commissions/parts/${partId}/earn`, b),
      unearnCommission: (partId: string) => call<DealCommission>('POST', `/finance/commissions/parts/${partId}/unearn`),
      receiveCommission: (b: ReceiptInput) => call('POST', '/finance/commissions/receipts', b),
      expectedCommission: (q: ExpectedFilter = {}) => call<ExpectedCommission>('GET', '/finance/commissions/expected', undefined, { ...q }),
      expectedParts: (bucket: string, q: ExpectedFilter = {}) => call<ExpectedRow[]>('GET', `/finance/commissions/expected/${bucket}`, undefined, { ...q }),
      remindCommission: (partId: string, b: { at: string; reason: string }) => call<DealCommission>('POST', `/finance/commissions/parts/${partId}/remind`, b),
      recordShare: (partId: string, date: string) => call<DealCommission>('POST', `/finance/commissions/parts/${partId}/share`, { date }),
      recordVat: (partId: string, date: string) => call<DealCommission>('POST', `/finance/commissions/parts/${partId}/vat`, { date }),
      taxes: () => call<TaxRates>('GET', '/finance/taxes'),
      taxMonth: (month: string) => call<TaxMonth>('GET', '/finance/taxes/month', undefined, { month }),
      setTax: (b: TaxRateInput) => call<TaxRates>('POST', '/finance/taxes', b),
      teamOwed: () => call<TeamOwedList>('GET', '/finance/team/owed'),
      teamOwedTo: (userId: string) => call<TeamMemberOwed>('GET', `/finance/team/owed/${userId}`),
      teamRates: () => call<TeamRates>('GET', '/finance/team/rates'),
      changeRate: (b: RateInput) => call<{ status: 'APPROVED' | 'PENDING' }>('POST', '/finance/team/rates', b),
      decideRate: (id: string, approve: boolean) => call('POST', `/finance/team/rates/${id}/decide`, { approve }),
      commissionTerms: () => call<TermsItem[]>('GET', '/finance/commissions/terms'),
      setCommissionTerms: (b: TermsInput) => call<TermsItem[]>('PUT', '/finance/commissions/terms', b),
      removeCommissionTerms: (id: string) => call<TermsItem[]>('DELETE', `/finance/commissions/terms/${id}`),
      staffCash: (q: { all?: boolean; q?: string } = {}) => call<StaffCashItem[]>('GET', '/finance/staff-cash', undefined, q),
      /** Employees who can be given cash. Empty in a company that keeps no employee files. */
      staffCashPeople: () => call<PersonRef[]>('GET', '/finance/staff-cash/people'),
      staffCashSummary: () => call<StaffCashSummary>('GET', '/finance/staff-cash/summary'),
      staffCashOne: (id: string) => call<StaffCashDetail>('GET', `/finance/staff-cash/${id}`),
      settleStaffCash: (id: string, b: StaffSettleInput) => call<StaffCashDetail>('POST', `/finance/staff-cash/${id}/settle`, b),
      remindStaffCash: (id: string, b: { at: string; reason: string }) => call<StaffCashDetail>('POST', `/finance/staff-cash/${id}/remind`, b),
      suppliers: (q: { q?: string; active?: boolean; limit?: number; cursor?: string } = {}) => call<Page<SupplierItem>>('GET', '/finance/suppliers', undefined, q),
      supplierSummary: () => call<SupplierSummary>('GET', '/finance/suppliers/summary'),
      supplier: (id: string) => call<SupplierDetail>('GET', `/finance/suppliers/${id}`),
      supplierStatement: (id: string, q: { from: string; to: string }) => call<SupplierStatement>('GET', `/finance/suppliers/${id}/statement`, undefined, q),
      addSupplier: (b: SupplierInput) => call<{ id: string }>('POST', '/finance/suppliers', b),
      updateSupplier: (id: string, b: Partial<SupplierInput> & { active?: boolean }) => call('PATCH', `/finance/suppliers/${id}`, b),
      invoices: (q: { filter?: InvoiceFilter; supplierId?: string; q?: string; limit?: number; cursor?: string } = {}) => call<Page<InvoiceItem>>('GET', '/finance/invoices', undefined, q),
      invoice: (id: string) => call<InvoiceDetail>('GET', `/finance/invoices/${id}`),
      addInvoice: (b: InvoiceInput) => call<{ id: string; number: number }>('POST', '/finance/invoices', b),
      updateInvoice: (id: string, b: { dueDate?: string; taxId?: string | null }) => call<InvoiceDetail>('PATCH', `/finance/invoices/${id}`, b),
      voidInvoice: (id: string, reason: string) => call<InvoiceDetail>('POST', `/finance/invoices/${id}/void`, { reason }),
      settleInvoice: (id: string, b: { paymentId: string; amount: number }) => call<InvoiceDetail>('POST', `/finance/invoices/${id}/settle`, b),
      unsettleInvoice: (id: string, paymentId: string) => call<InvoiceDetail>('POST', `/finance/invoices/${id}/unsettle`, { paymentId }),
      months: () => call<MonthItem[]>('GET', '/finance/months'),
      lockMonth: (month: string) => call<MonthItem[]>('POST', `/finance/months/${month}/lock`),
      reopenMonth: (month: string, reason: string) => call<MonthItem[]>('POST', `/finance/months/${month}/reopen`, { reason }),
      history: (q: { limit?: number; cursor?: string } = {}) => call<Page<FinanceEventItem>>('GET', '/finance/history', undefined, q),
    },
    settings: {
      rules: () => call<CompanyRules>('GET', '/settings/rules'),
      updateRules: (r: CompanyRules) => call<CompanyRules>('PUT', '/settings/rules', r),
      targets: () =>
        call<
          Array<{
            id: string;
            userId: string;
            name: string;
            interestedPerDay: number;
            meetingsPerWeek: number;
            reason: string | null;
          }>
        >('GET', '/settings/targets'),
      setTarget: (t: {
        userId: string;
        interestedPerDay: number;
        meetingsPerWeek: number;
        reason?: string | null;
      }) => call('PUT', '/settings/targets', t),
      removeTarget: (userId: string) => call('DELETE', `/settings/targets/${userId}`),
    },
    audit: {
      /** Admin changes, newest first. GM and CEO only. */
      list: (q: { group?: AuditGroup; q?: string; limit?: number; cursor?: string } = {}) => call<Page<AuditItem>>('GET', '/audit', undefined, q),
    },
    hr: {
      employees: (q: { q?: string; view?: EmployeeView; limit?: number; cursor?: string } = {}) => call<Page<EmployeeItem>>('GET', '/hr/employees', undefined, q),
      counts: () => call<EmployeeCounts>('GET', '/hr/employees/counts'),
      /** Who can be placed in the org chart. */
      choices: (q?: string) => call<EmployeeChoice[]>('GET', '/hr/employees/choices', undefined, { q }),
      employee: (id: string) => call<EmployeeDetail>('GET', `/hr/employees/${id}`),
      addEmployee: (b: EmployeeInput) => call<{ id: string }>('POST', '/hr/employees', b),
      updateEmployee: (id: string, b: Partial<EmployeeInput>) => call('PATCH', `/hr/employees/${id}`, b),
      leave: (id: string, b: { day: string; reason: string; kind?: LeavingKind }) => call('POST', `/hr/employees/${id}/leave`, b),
      comeBack: (id: string) => call('POST', `/hr/employees/${id}/come-back`),
      askSalary: (id: string, b: SalaryInput) => call<{ status: 'PENDING' | 'APPROVED' }>('POST', `/hr/employees/${id}/salaries`, b),
      decideSalary: (id: string, salaryId: string, approve: boolean, note?: string) => call('POST', `/hr/employees/${id}/salaries/${salaryId}/decide`, { approve, note }),
      cancelSalary: (id: string, salaryId: string) => call('POST', `/hr/employees/${id}/salaries/${salaryId}/cancel`),
      addPaper: (id: string, file: File, b: { kind: EmployeePaper; expiresOn?: string | null }) => {
        const fd = new FormData();
        fd.append('kind', b.kind);
        if (b.expiresOn) fd.append('expiresOn', b.expiresOn);
        fd.append('file', file, file.name);
        return call<{ id: string }>('POST', `/hr/employees/${id}/papers`, fd);
      },
      paperUrl: (id: string, paperId: string) => call<{ url: string }>('GET', `/hr/employees/${id}/papers/${paperId}/url`),
      removePaper: (id: string, paperId: string) => call('DELETE', `/hr/employees/${id}/papers/${paperId}`),
      me: () => call<EmployeeFile>('GET', '/hr/me'),
      updateMe: (b: OwnFileInput) => call('PATCH', '/hr/me', b),
      myPaperUrl: (paperId: string) => call<{ url: string }>('GET', `/hr/me/papers/${paperId}/url`),
      leaveWaiting: () => call<LeaveToDecide[]>('GET', '/hr/leave/waiting'),
      leaveUpcoming: () => call<LeaveItem[]>('GET', '/hr/leave'),
      decideLeave: (id: string, b: { approve: boolean; note?: string; pay?: number }) => call('POST', `/hr/leave/${id}/decide`, b),
      cutLeave: (id: string, b: { lastDay: string | null; note: string }) => call('POST', `/hr/leave/${id}/cut`, b),
      leaveOf: (id: string) => call<EmployeeLeave>('GET', `/hr/leave/employees/${id}`),
      enterLeave: (id: string, b: LeaveInput & { pay?: number }) => call<{ id: string }>('POST', `/hr/leave/employees/${id}`, b),
      adjustLeave: (id: string, b: { days: number; reason: string }) => call('POST', `/hr/leave/employees/${id}/adjust`, b),
      setLeaveDays: (id: string, days: number | null) => call('PUT', `/hr/leave/employees/${id}/days`, { days }),
      leavePaperUrl: (id: string) => call<{ url: string }>('GET', `/hr/leave/${id}/paper/url`),
      myLeave: () => call<OwnLeave>('GET', '/hr/me/leave'),
      previewLeave: (q: { kind: LeaveKind; from: string; to: string }) => call<LeavePreview>('GET', '/hr/me/leave/preview', undefined, q),
      askLeave: (b: LeaveInput) => call<{ id: string }>('POST', '/hr/me/leave', b),
      cancelLeave: (id: string) => call('POST', `/hr/me/leave/${id}/cancel`),
      addLeavePaper: (id: string, file: Blob | NativeFile, name?: string) => {
        const fd = new FormData();
        addFile(fd, file, name);
        return call('POST', `/hr/me/leave/${id}/paper`, fd);
      },
      myLeavePaperUrl: (id: string) => call<{ url: string }>('GET', `/hr/me/leave/${id}/paper/url`),
      payrollSetup: () => call<PayrollSetup>('GET', '/hr/payroll/setup'),
      setPayroll: (b: PayrollSettings) => call<PayrollSetup>('PUT', '/hr/payroll/setup', b),
      payrolls: () => call<PayrollMonthItem[]>('GET', '/hr/payroll'),
      payroll: (month: string) => call<Payroll>('GET', `/hr/payroll/${month}`),
      addExtra: (month: string, b: ExtraInput) => call<Payroll>('POST', `/hr/payroll/${month}/extras`, b),
      removeExtra: (month: string, id: string) => call<Payroll>('DELETE', `/hr/payroll/${month}/extras/${id}`),
      sendPayroll: (month: string, b: PayrollSendInput) => call<Payroll>('POST', `/hr/payroll/${month}/send`, b),
      decidePayroll: (month: string, b: { approve: boolean; net: number; note?: string }) => call<Payroll>('POST', `/hr/payroll/${month}/decide`, b),
      takeBackPayroll: (month: string, reason: string) => call<Payroll>('POST', `/hr/payroll/${month}/take-back`, { reason }),
      commission: () => call<CommissionApprovals>('GET', '/hr/payroll/commission'),
      approveCommission: (items: Array<{ entryId: string; userId: string; amount: number }>) => call<CommissionApprovals>('POST', '/hr/payroll/commission', { items }),
      withdrawCommission: (id: string) => call<CommissionApprovals>('DELETE', `/hr/payroll/commission/${id}`),
      advances: () => call<AdvanceItem[]>('GET', '/hr/payroll/advances'),
      decideAdvance: (id: string, b: { approve: boolean; months?: number; note?: string }) => call('POST', `/hr/payroll/advances/${id}/decide`, b),
      dropAdvance: (id: string) => call('POST', `/hr/payroll/advances/${id}/cancel`),
      payAdvance: (id: string, b: { moneyAccountId: string; memo: string }) => call<{ id: string; number: number }>('POST', `/hr/payroll/advances/${id}/pay`, b),
      myPay: () => call<OwnPay>('GET', '/hr/me/pay'),
      payOf: (id: string) => call<OwnPay>('GET', `/hr/employees/${id}/pay`),
      askAdvance: (b: AdvanceInput) => call('POST', '/hr/me/advances', b),
      cancelAdvance: (id: string) => call('POST', `/hr/me/advances/${id}/cancel`),
      moves: () => call<Moves>('GET', '/hr/moves'),
      movesOf: (id: string) => call<EmployeeMoves>('GET', `/hr/moves/people/${id}`),
      startLeaving: (id: string, b: { kind: LeavingKind; lastDay: string; reason: string }) => call<EmployeeMoves>('POST', `/hr/moves/people/${id}/leaving`, b),
      decideLeaving: (id: string, b: { approve: boolean; lastDay?: string; note?: string }) => call<EmployeeMoves>('POST', `/hr/moves/people/${id}/leaving/decide`, b),
      cancelLeaving: (id: string) => call<EmployeeMoves>('DELETE', `/hr/moves/people/${id}/leaving`),
      giveProperty: (id: string, b: HeldInput) => call<EmployeeMoves>('POST', `/hr/moves/people/${id}/property`, b),
      propertyBack: (propertyId: string, b: { day: string; note: string }) => call<EmployeeMoves>('POST', `/hr/moves/property/${propertyId}/back`, b),
      writeLetter: (id: string, b: LetterInput) => call<{ id: string }>('POST', `/hr/moves/people/${id}/letters`, b),
      letter: (letterId: string) => call<LetterDetail>('GET', `/hr/moves/letters/${letterId}`),
      answerLetter: (letterId: string, b: { ready: boolean; note?: string }) => call<LetterDetail>('POST', `/hr/moves/letters/${letterId}/answer`, b),
      myMoves: () => call<EmployeeMoves>('GET', '/hr/me/moves'),
      resign: (b: { lastDay: string; reason: string }) => call<EmployeeMoves>('POST', '/hr/me/moves/resign', b),
      withdrawResignation: () => call<EmployeeMoves>('DELETE', '/hr/me/moves/resign'),
      confirmProperty: (propertyId: string) => call<EmployeeMoves>('POST', `/hr/me/moves/property/${propertyId}/confirm`),
      askLetter: (b: LetterInput) => call<EmployeeMoves>('POST', '/hr/me/moves/letters', b),
      cancelLetter: (letterId: string) => call<EmployeeMoves>('DELETE', `/hr/me/moves/letters/${letterId}`),
      hiring: () => call<HiringBoard>('GET', '/hr/hiring'),
      askHire: (b: OpeningInput) => call<{ id: string }>('POST', '/hr/hiring/jobs', b),
      hire: (id: string) => call<OpeningDetail>('GET', `/hr/hiring/jobs/${id}`),
      decideHire: (id: string, b: { approve: boolean; note?: string }) => call('POST', `/hr/hiring/jobs/${id}/decide`, b),
      closeHire: (id: string, note?: string) => call('POST', `/hr/hiring/jobs/${id}/close`, { note }),
      addCandidate: (jobId: string, b: CandidateInput, cv?: File | null) => call<{ id: string }>('POST', `/hr/hiring/jobs/${jobId}/candidates`, withFile(b, cv)),
      interviewers: () => call<PersonRef[]>('GET', '/hr/hiring/interviewers'),
      candidate: (id: string) => call<CandidateDetail>('GET', `/hr/hiring/candidates/${id}`),
      updateCandidate: (id: string, b: Partial<CandidateInput>) => call<CandidateDetail>('PATCH', `/hr/hiring/candidates/${id}`, b),
      removeCandidate: (id: string) => call('DELETE', `/hr/hiring/candidates/${id}`),
      setCandidateCv: (id: string, cv: File) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/cv`, withFile({}, cv)),
      candidateCvUrl: (id: string) => call<{ url: string }>('GET', `/hr/hiring/candidates/${id}/cv/url`),
      addCandidateNote: (id: string, text: string) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/notes`, { text }),
      endCandidate: (id: string, b: { stage: 'REJECTED' | 'WITHDREW'; note?: string }) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/end`, b),
      reopenCandidate: (id: string) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/reopen`),
      bookInterview: (id: string, b: InterviewInput) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/interviews`, b),
      cancelInterview: (id: string) => call<CandidateDetail>('POST', `/hr/hiring/interviews/${id}/cancel`),
      makeOffer: (id: string, b: OfferInput) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/offer`, b),
      decideOffer: (id: string, b: { approve: boolean; note?: string }) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/offer/decide`, b),
      endOffer: (id: string, b: { status: 'DECLINED' | 'CANCELLED'; note?: string }) => call<CandidateDetail>('POST', `/hr/hiring/candidates/${id}/offer/end`, b),
      hireCandidate: (id: string) => call<{ employeeId: string }>('POST', `/hr/hiring/candidates/${id}/hire`),
      myHiring: () => call<OwnHiring>('GET', '/hr/me/hiring'),
      sendFriend: (b: FriendInput, cv?: File | NativeFile | null) => call<OwnHiring>('POST', '/hr/me/hiring/friends', withFile(b, cv)),
      answerInterview: (id: string, b: { verdict: Verdict; feedback: string }) => call<OwnHiring>('POST', `/hr/me/hiring/interviews/${id}/answer`, b),
      myInterviewCvUrl: (id: string) => call<{ url: string }>('GET', `/hr/me/hiring/interviews/${id}/cv/url`),
      attendance: (day?: string) => call<AttendanceBoard>('GET', '/hr/attendance', undefined, { day }),
      attendanceOf: (id: string, month?: string) => call<AttendanceMonth>('GET', `/hr/attendance/employees/${id}`, undefined, { month }),
      fixDay: (id: string, day: string, b: DayFixInput) => call('PUT', `/hr/attendance/employees/${id}/days/${day}`, b),
      setHours: (id: string, b: OwnHours) => call('PUT', `/hr/attendance/employees/${id}/hours`, b),
      fixes: () => call<AttendanceFix[]>('GET', '/hr/attendance/fixes'),
      decideFix: (id: string, approve: boolean, note?: string) => call('POST', `/hr/attendance/fixes/${id}/decide`, { approve, note }),
      attendanceSetup: () => call<AttendanceSetup>('GET', '/hr/attendance/setup'),
      setAttendanceRules: (b: AttendanceRules) => call<AttendanceSetup>('PUT', '/hr/attendance/setup', b),
      addWorkPlace: (b: WorkPlaceInput) => call<AttendanceSetup>('POST', '/hr/attendance/places', b),
      removeWorkPlace: (id: string) => call<AttendanceSetup>('DELETE', `/hr/attendance/places/${id}`),
      addHoliday: (b: Holiday) => call<AttendanceSetup>('POST', '/hr/attendance/holidays', b),
      removeHoliday: (day: string) => call<AttendanceSetup>('DELETE', `/hr/attendance/holidays/${day}`),
      myToday: () => call<AttendanceToday>('GET', '/hr/me/attendance/today'),
      myAttendance: (month?: string) => call<AttendanceMonth>('GET', '/hr/me/attendance', undefined, { month }),
      checkIn: (b: CheckInput) => call<AttendanceToday>('POST', '/hr/me/attendance/in', b),
      checkOut: (b: CheckInput) => call<AttendanceToday>('POST', '/hr/me/attendance/out', b),
      askFix: (b: FixInput) => call<{ id: string }>('POST', '/hr/me/attendance/fixes', b),
      cancelFix: (id: string) => call('POST', `/hr/me/attendance/fixes/${id}/cancel`),
    },
    org: {
      companies: () => call<CompanyItem[]>('GET', '/org/companies'),
      createCompany: (b: { name: string; slug: string }) => call<CompanyItem>('POST', '/org/companies', b),
      tree: (companyId?: string) => call<OrgTree>('GET', '/org/tree', undefined, { companyId }),
      createUnit: (b: { parentId: string; kind: OrgUnitKind; name: string }) =>
        call<OrgUnitItem>('POST', '/org/units', b),
      renameUnit: (id: string, name: string) => call<OrgUnitItem>('PATCH', `/org/units/${id}`, { name }),
      deleteUnit: (id: string) => call('DELETE', `/org/units/${id}`),
      people: (q: { q?: string; userId?: string; active?: boolean; limit?: number; cursor?: string } = {}) =>
        call<Page<PersonItem>>('GET', '/org/people', undefined, q),
      createUser: (b: NewPersonInput) =>
        call<{ id: string; name: string; email: string }>('POST', '/org/users', b),
      updateUser: (id: string, b: { name?: string; email?: string; phone?: string | null }) =>
        call('PATCH', `/org/users/${id}`, b),
      setPassword: (id: string, password: string) => call('POST', `/org/users/${id}/password`, { password }),
      /** Turning off someone with open leads needs `handover`; without it the call fails with 409 OPEN_LEADS. */
      setActive: (id: string, active: boolean, handover?: HandoverChoice) =>
        call('POST', `/org/users/${id}/active`, { active, handover }),
      /** What they would leave behind: with their whole login, or through one place. */
      handoverPlan: (id: string, membershipId?: string) =>
        call<HandoverPlan>('GET', `/org/users/${id}/handover`, undefined, { membershipId }),
      addMembership: (b: { userId: string; companyId: string; orgUnitId: string; role: Role }) =>
        call('POST', '/org/memberships', b),
      moveMembership: (id: string, b: { orgUnitId: string; role: Role; handover?: HandoverChoice }) =>
        call('PATCH', `/org/memberships/${id}`, b),
      removeMembership: (id: string, handover?: HandoverChoice) =>
        call('DELETE', `/org/memberships/${id}`, undefined, { handover }),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
