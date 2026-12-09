import { useEffect, useMemo, useState } from "react";
import {
  azureCategory,
  typeLabel,
  type AzureGroup,
  type AzureResource,
  type AzureScope,
  type AzureSetup,
  type AzureState,
  type AzureStatus,
  type TfRef,
} from "@shared/devAzure";
import { t } from "@shared/i18n";
import type { MenuState } from "../ContextMenu";
import { AzureTypeIcon } from "./azureIcons";
import { DevAzureDetail, type AzureItem } from "./DevAzureDetail";

// Dev mode's Azure view of one project: the resources of its resource groups (read through the Azure CLI) with
// their state, address, a link to the Azure portal and the Terraform block in the repository that deploys them.
// Until the project has a scope (subscription + groups), the view offers to choose one, preselecting the groups
// the project's Terraform names.

const api = window.api;

export const AZURE_ICON: Record<AzureState, string> = {
  running: "●",
  ok: "✓",
  stopped: "■",
  failed: "✗",
  provisioning: "◐",
  unknown: "•",
};
/** The CI icon colours, reused. */
const ICON_CLASS: Record<AzureState, string> = {
  running: "success",
  ok: "success",
  stopped: "cancelled",
  failed: "failure",
  provisioning: "running",
  unknown: "neutral",
};

export function AzureIcon({ state }: { state: AzureState }): React.JSX.Element {
  return (
    <span
      className={`dv-ci-icon ${ICON_CLASS[state]}`}
      title={t(`devAzure.state.${state}`)}
    >
      {AZURE_ICON[state]}
    </span>
  );
}

export interface AzureViewState {
  status: AzureStatus | null;
  error: string | null;
  loading: boolean;
}

interface Props {
  root: string;
  scope: AzureScope | null;
  state: AzureViewState | undefined;
  onRefresh(): void;
  onScope(scope: AzureScope | null): void;
  /** Opens a project file (relative, with '/') at a line in the explorer's editor. */
  onOpenFile(file: string, line: number): void;
  showMenu(menu: MenuState): void;
  showError(err: unknown): void;
}

type SortKey = "name" | "type" | "state" | "location";
const COLS =
  "minmax(190px, 2fr) minmax(110px, 1fr) 104px minmax(150px, 1.6fr) 96px minmax(110px, 1fr)";
/** With the detail open: name, state and Terraform; the rest is in the detail. */
const NARROW_COLS = "minmax(150px, 2fr) 104px minmax(90px, 1fr)";
/** Worst first, when sorted by state. */
const STATE_ORDER: Record<AzureState, number> = {
  failed: 0,
  provisioning: 1,
  stopped: 2,
  unknown: 3,
  running: 4,
  ok: 5,
};

export function DevAzure(p: Props): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({
    key: "name",
    asc: true,
  });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const status = p.state?.status ?? null;
  const problem = status?.problem ?? null;

  if (problem)
    return (
      <Problem
        problem={problem}
        loading={p.state?.loading ?? false}
        onRefresh={p.onRefresh}
      />
    );
  if (!p.scope || editing)
    return (
      <ScopePicker
        root={p.root}
        scope={p.scope}
        onSave={(scope) => {
          setEditing(false);
          p.onScope(scope);
        }}
        onCancel={p.scope ? () => setEditing(false) : null}
        onDisconnect={
          p.scope ? () => (setEditing(false), p.onScope(null)) : null
        }
        showError={p.showError}
      />
    );

  const sub = status?.subscription ?? null;
  const all = status?.resources ?? [];
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (r: AzureResource): boolean =>
    words.every((w) =>
      `${r.name} ${typeLabel(r.type, r.kind)} ${r.type} ${r.endpoint ?? ""} ${r.location} ${t(`devAzure.state.${r.state}`)}`
        .toLowerCase()
        .includes(w),
    );
  const compare = (a: AzureResource, b: AzureResource): number => {
    const by =
      sort.key === "type"
        ? typeLabel(a.type, a.kind).localeCompare(typeLabel(b.type, b.kind))
        : sort.key === "state"
          ? STATE_ORDER[a.state] - STATE_ORDER[b.state]
          : sort.key === "location"
            ? a.location.localeCompare(b.location)
            : 0;
    return (
      (by || a.name.localeCompare(b.name, undefined, { sensitivity: "base" })) *
      (sort.asc ? 1 : -1)
    );
  };
  const groups: AzureGroup[] =
    status?.groups ??
    p.scope.groups.map((name) => ({
      name,
      id: "",
      location: "",
      state: "unknown",
      missing: false,
      tf: [],
    }));
  const item: AzureItem | null = (() => {
    const r = all.find((x) => x.id === selected);
    if (r) return { kind: "resource", resource: r };
    const g = groups.find((x) => x.id && x.id === selected);
    return g ? { kind: "group", group: g } : null;
  })();

  const wide = !item;
  const cols = wide ? COLS : NARROW_COLS;
  const openTf = (refs: TfRef[], e: React.MouseEvent): void => {
    e.stopPropagation();
    if (refs.length === 1) return p.onOpenFile(refs[0].file, refs[0].line);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    p.showMenu({
      x: r.left,
      y: r.bottom + 2,
      items: refs.map((ref) => ({
        label: `${ref.address} · ${ref.file}:${ref.line}`,
        onClick: () => p.onOpenFile(ref.file, ref.line),
      })),
    });
  };
  const portal = (id: string): void => {
    if (sub) void api.azure.openPortal(sub.tenant, id).catch(p.showError);
  };
  const menu = (
    e: React.MouseEvent,
    id: string,
    r: AzureResource | null,
    tf: TfRef[],
  ): void => {
    e.preventDefault();
    setSelected(id);
    p.showMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(r?.url
          ? [
              {
                label: t("devAzure.openSite"),
                onClick: () =>
                  void api.azure.openUrl(r.url!).catch(p.showError),
              },
            ]
          : []),
        {
          label: t("devAzure.openPortal"),
          disabled: !sub,
          onClick: () => portal(id),
        },
        ...tf.map((ref) => ({
          label: t("devAzure.openTerraform", {
            address: ref.address,
            file: ref.file,
            line: String(ref.line),
          }),
          onClick: () => p.onOpenFile(ref.file, ref.line),
        })),
        "separator" as const,
        ...(r?.endpoint
          ? [
              {
                label: t("devAzure.copy", { text: r.endpoint }),
                onClick: () =>
                  void api.copyText(r.endpoint!).catch(p.showError),
              },
            ]
          : []),
        {
          label: t("devAzure.copyId"),
          onClick: () => void api.copyText(id).catch(p.showError),
        },
      ],
    });
  };
  const tfCell = (refs: TfRef[]): React.ReactNode =>
    refs.length ? (
      <button
        className={`dv-az-tf${refs[0].exact ? "" : " guess"}`}
        title={
          refs
            .map((r) =>
              t("devAzure.openTerraform", {
                address: r.address,
                file: r.file,
                line: String(r.line),
              }),
            )
            .join("\n") + (refs[0].exact ? "" : `\n(${t("devAzure.guess")})`)
        }
        onClick={(e) => openTf(refs, e)}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        ⬡{" "}
        {refs.length === 1
          ? refs[0].address.replace(/^azurerm_/, "")
          : `${t("devAzure.terraform")} (${refs.length})`}
        {refs[0].exact ? "" : " ?"}
      </button>
    ) : (
      <span className="muted" title={t("devAzure.noTerraform")}>
        —
      </span>
    );
  const head = (key: SortKey | null, label: string): React.ReactNode => (
    <div
      role="columnheader"
      className={`col-header${key && sort.key === key ? " sorted" : ""}`}
      aria-sort={
        key && sort.key === key
          ? sort.asc
            ? "ascending"
            : "descending"
          : undefined
      }
      onClick={() =>
        key && setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }))
      }
    >
      {label}
      {key && sort.key === key && (
        <span className="sort-arrow">{sort.asc ? "▲" : "▼"}</span>
      )}
    </div>
  );
  const toggle = (name: string): void =>
    setCollapsed((set) => {
      const next = new Set(set);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const renderGroup = (g: AzureGroup): React.ReactNode => {
    const list = all
      .filter((r) => r.group.toLowerCase() === g.name.toLowerCase() && shown(r))
      .sort(compare);
    if (words.length && !list.length) return null;
    const open = !collapsed.has(g.name);
    return (
      <div key={g.name} role="rowgroup">
        <div
          role="row"
          aria-selected={!!g.id && g.id === selected}
          className={`row dv-az-grouprow${g.id && g.id === selected ? " selected" : ""}`}
          style={{ gridTemplateColumns: cols }}
          onClick={() => g.id && setSelected(g.id)}
          onDoubleClick={() => toggle(g.name)}
          onContextMenu={(e) => g.id && menu(e, g.id, null, g.tf)}
        >
          <div className="cell name">
            <span className="row-expander">
              <button
                className="row-toggle"
                aria-expanded={open}
                tabIndex={-1}
                onClick={(e) => (e.stopPropagation(), toggle(g.name))}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <svg
                  viewBox="0 0 10 10"
                  width="10"
                  height="10"
                  aria-hidden="true"
                >
                  <path
                    d="M3.5 2 6.5 5 3.5 8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </span>
            <span className="icon-wrap">
              <AzureTypeIcon category="group" />
            </span>
            <span className="name-text">{g.name}</span>
            <span className="muted dv-az-count">
              {status ? list.length : ""}
            </span>
          </div>
          {wide && <div className="cell muted">{t("devAzure.group")}</div>}
          <div className="cell dv-az-statecell">
            <AzureIcon state={g.missing ? "failed" : g.state} />
            {g.missing
              ? t("devAzure.missingShort")
              : t(`devAzure.state.${g.state}`)}
          </div>
          {wide && <div className="cell" />}
          {wide && <div className="cell muted">{g.location}</div>}
          <div className="cell">{tfCell(g.tf)}</div>
        </div>
        {open && g.missing && (
          <div className="dv-muted dv-az-note">{t("devAzure.missing")}</div>
        )}
        {open && !g.missing && !list.length && (
          <div className="dv-muted dv-az-note">
            {status ? t("devAzure.empty") : t("devAzure.loading")}
          </div>
        )}
        {open &&
          list.map((r) => (
            <div
              key={r.id}
              role="row"
              aria-selected={r.id === selected}
              className={`row dv-az-row ${r.state}${r.id === selected ? " selected" : ""}`}
              style={{ gridTemplateColumns: cols }}
              onClick={() => setSelected(r.id)}
              onDoubleClick={() => portal(r.id)}
              onContextMenu={(e) => menu(e, r.id, r, r.tf)}
            >
              <div className="cell name dv-az-indent" title={r.name}>
                <span className="icon-wrap">
                  <AzureTypeIcon category={azureCategory(r.type, r.kind)} />
                </span>
                <span className="name-text">{r.name}</span>
              </div>
              {wide && (
                <div
                  className="cell muted"
                  title={`${r.type}${r.kind ? ` (${r.kind})` : ""}${r.sku ? ` · ${r.sku}` : ""}`}
                >
                  {typeLabel(r.type, r.kind)}
                </div>
              )}
              <div className="cell dv-az-statecell" title={r.stateText}>
                <AzureIcon state={r.state} />
                {t(`devAzure.state.${r.state}`)}
              </div>
              {wide && (
                <div className="cell dv-az-endpoint">
                  {r.url ? (
                    <a
                      href={r.url}
                      title={t("devAzure.openUrl", { url: r.url })}
                      onClick={(e) => (
                        e.preventDefault(),
                        e.stopPropagation(),
                        void api.azure.openUrl(r.url!).catch(p.showError)
                      )}
                    >
                      {r.endpoint}
                    </a>
                  ) : r.endpoint ? (
                    <span className="muted mono" title={r.endpoint}>
                      {r.endpoint}
                    </span>
                  ) : null}
                </div>
              )}
              {wide && <div className="cell muted">{r.location}</div>}
              <div className="cell">{tfCell(r.tf)}</div>
            </div>
          ))}
      </div>
    );
  };

  return (
    <div className="dv-ci dv-az">
      <div className="dv-graph-bar">
        <strong className="dv-ellipsis">
          {sub?.name ?? p.scope.subscription}
        </strong>
        {status && (
          <span className="dv-muted">
            {status.terraform.files
              ? t("devAzure.tfSummary", {
                  resources: String(status.terraform.resources),
                  files: String(status.terraform.files),
                })
              : t("devAzure.noTf")}
          </span>
        )}
        <span className="dv-spacer" />
        <input
          className="dv-input dv-az-filter"
          value={filter}
          placeholder={t("devAzure.filter")}
          aria-label={t("devAzure.filter")}
          onChange={(e) => setFilter(e.target.value)}
        />
        {p.state?.loading && <span className="status-dot working" />}
        <button
          className="dv-btn"
          disabled={p.state?.loading}
          onClick={p.onRefresh}
        >
          ↻ {t("devAzure.refresh")}
        </button>
        <button className="dv-btn" onClick={() => setEditing(true)}>
          {t("devAzure.changeScope")}
        </button>
      </div>
      {p.state?.error && <div className="dv-checks-error">{p.state.error}</div>}
      <div className="dv-ci-body">
        <div
          className={`sys-procs dv-az-list${wide ? "" : " narrow"}`}
          role="table"
        >
          <div
            className="list-header"
            role="row"
            style={{ gridTemplateColumns: cols }}
          >
            {head("name", t("devAzure.col.name"))}
            {wide && head("type", t("devAzure.col.type"))}
            {head("state", t("devAzure.col.state"))}
            {wide && head(null, t("devAzure.col.address"))}
            {wide && head("location", t("devAzure.col.location"))}
            {head(null, t("devAzure.terraform"))}
          </div>
          {groups.map(renderGroup)}
          {words.length > 0 && !all.some(shown) && (
            <div className="dv-muted dv-az-note">{t("devAzure.noMatch")}</div>
          )}
        </div>
        {item && (
          <DevAzureDetail
            key={selected}
            item={item}
            subscription={sub}
            resources={all}
            onOpenTerraform={openTf}
            onClose={() => setSelected(null)}
            showError={p.showError}
          />
        )}
      </div>
    </div>
  );
}

function Problem(p: {
  problem: "noAz" | "notSignedIn";
  loading: boolean;
  onRefresh(): void;
}): React.JSX.Element {
  return (
    <div className="dv-ci">
      <div className="dv-empty">
        <h2>Azure</h2>
        <p>{t(`devAzure.${p.problem}`)}</p>
        <code className="dv-ci-cmd">
          {p.problem === "noAz" ? "brew install azure-cli" : "az login"}
        </code>
        <button className="dv-btn" disabled={p.loading} onClick={p.onRefresh}>
          ↻ {t("devAzure.refresh")}
        </button>
      </div>
    </div>
  );
}

interface PickerProps {
  root: string;
  scope: AzureScope | null;
  onSave(scope: AzureScope): void;
  onCancel: (() => void) | null;
  onDisconnect: (() => void) | null;
  showError(err: unknown): void;
}

/** The suggested groups of a subscription, lower case. */
const suggestedIn = (setup: AzureSetup, sub: string): Set<string> =>
  new Set(
    setup.suggested
      .filter((x) => x.startsWith(`${sub}/`))
      .map((x) => x.slice(sub.length + 1).toLowerCase()),
  );

/** Subscription and resource groups of the project; the groups its Terraform names come first, checked. */
function ScopePicker(p: PickerProps): React.JSX.Element {
  const [setup, setSetup] = useState<AzureSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [subscription, setSubscription] = useState(p.scope?.subscription ?? "");
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    new Set(p.scope?.groups.map((g) => g.toLowerCase()) ?? []),
  );
  const [filter, setFilter] = useState("");

  useEffect(() => {
    let alive = true;
    setError(null);
    void api.azure.setup(p.root).then(
      (s) => {
        if (!alive) return;
        setSetup(s);
        if (p.scope) return;
        // Without a scope: the subscription of the suggested groups, else the default one, and its suggestions checked.
        const first = s.suggested[0]?.split("/")[0];
        const sub =
          first ??
          s.subscriptions.find((x) => x.isDefault)?.id ??
          s.subscriptions[0]?.id ??
          "";
        setSubscription(sub);
        setChecked(suggestedIn(s, sub));
      },
      (err: unknown) =>
        alive && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      alive = false;
    };
  }, [p.root, p.scope, attempt]);

  const suggested = useMemo(() => new Set(setup?.suggested ?? []), [setup]);
  if (setup?.problem)
    return (
      <Problem
        problem={setup.problem}
        loading={false}
        onRefresh={() => setAttempt((n) => n + 1)}
      />
    );

  const words = filter.trim().toLowerCase();
  const groups = (setup?.groups ?? [])
    .filter(
      (g) =>
        g.subscription === subscription &&
        (!words ||
          g.name.toLowerCase().includes(words) ||
          checked.has(g.name.toLowerCase())),
    )
    .sort(
      (a, b) =>
        Number(suggested.has(`${b.subscription}/${b.name}`)) -
          Number(suggested.has(`${a.subscription}/${a.name}`)) ||
        a.name.localeCompare(b.name),
    );
  const chosen = (setup?.groups ?? [])
    .filter(
      (g) =>
        g.subscription === subscription && checked.has(g.name.toLowerCase()),
    )
    .map((g) => g.name);
  const toggle = (name: string): void =>
    setChecked((set) => {
      const next = new Set(set);
      if (!next.delete(name.toLowerCase())) next.add(name.toLowerCase());
      return next;
    });

  return (
    <div className="dv-ci dv-az">
      <div className="dv-az-setup">
        <h2>Azure</h2>
        <p className="dv-muted">{t("devAzure.intro")}</p>
        {error && <div className="dv-checks-error">{error}</div>}
        {!setup && !error && (
          <p className="dv-muted">{t("devAzure.loadingSetup")}</p>
        )}
        {setup && (
          <>
            <label className="dv-az-field">
              <span>{t("devAzure.subscription")}</span>
              <select
                className="dv-input"
                value={subscription}
                onChange={(e) => {
                  setSubscription(e.target.value);
                  setChecked(suggestedIn(setup, e.target.value));
                }}
              >
                {setup.subscriptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="dv-az-field">
              <span>{t("devAzure.groups")}</span>
              <input
                className="dv-input"
                value={filter}
                placeholder={t("devAzure.filter")}
                aria-label={t("devAzure.filter")}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <div className="dv-az-groups">
              {groups.length ? (
                groups.map((g) => (
                  <label key={g.name} className="dv-az-check">
                    <input
                      type="checkbox"
                      checked={checked.has(g.name.toLowerCase())}
                      onChange={() => toggle(g.name)}
                    />
                    <span className="dv-ellipsis">{g.name}</span>
                    {suggested.has(`${g.subscription}/${g.name}`) && (
                      <span className="dv-pill">{t("devAzure.suggested")}</span>
                    )}
                    <span className="dv-spacer" />
                    <span className="dv-muted">{g.location}</span>
                  </label>
                ))
              ) : (
                <span className="dv-muted">{t("devAzure.noGroups")}</span>
              )}
            </div>
          </>
        )}
        <div className="dv-ci-actions">
          <button
            className="dv-btn primary"
            disabled={!chosen.length}
            onClick={() => p.onSave({ subscription, groups: chosen })}
          >
            {t("devAzure.save")}
          </button>
          {p.onCancel && (
            <button className="dv-btn" onClick={p.onCancel}>
              {t("dialog.cancel")}
            </button>
          )}
          {error && (
            <button className="dv-btn" onClick={() => setAttempt((n) => n + 1)}>
              ↻ {t("devAzure.refresh")}
            </button>
          )}
          <span className="dv-spacer" />
          {p.onDisconnect && (
            <button className="dv-btn" onClick={p.onDisconnect}>
              {t("devAzure.disconnect")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
