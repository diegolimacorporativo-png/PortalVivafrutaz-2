import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Send, History, RefreshCw } from "lucide-react";
import { fetchWithAuth } from "@/lib/fetchWithAuth";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";

const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const mondayOf = (date: Date) => {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return localDate(monday);
};
type CompanyOption = { id: number; companyName: string };
type AssignedLine = { id: number; familyId: number; familyName: string; number: number; name: string; active: boolean; scopeId: number; scopeProductName: string | null; scopeQuantity: number; dayOfWeek: string };

async function readJson(url: string, companyId?: string) {
  const response = await fetchWithAuth(url, { headers: companyId ? { "X-Empresa-Id": companyId } : undefined });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error?.message ?? result?.message ?? "Não foi possível carregar os dados.");
  return result;
}

export default function ContractLines() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [companyId, setCompanyId] = useState("");
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [lineId, setLineId] = useState("");
  const [draftId, setDraftId] = useState<number | null>(null);
  const [familyId, setFamilyId] = useState("");
  const [newFamily, setNewFamily] = useState({ code: "", name: "" });
  const [newLineName, setNewLineName] = useState("");
  const [newItem, setNewItem] = useState({ productId: "", quantity: "1" });
  const [draftItems, setDraftItems] = useState<Array<{ productId: number; quantity: number }>>([]);
  const [saving, setSaving] = useState(false);

  const { data: companies = [] } = useQuery<CompanyOption[]>({
    queryKey: ["/api/companies/tenant-options"],
    queryFn: () => readJson("/api/companies/tenant-options"),
  });
  useEffect(() => {
    if (!companyId && companies.length) {
      const preferred = Number((user as any)?.empresaId);
      setCompanyId(String(companies.some(company => company.id === preferred) ? preferred : companies[0].id));
    }
  }, [companies, companyId, user]);
  const company = companies.find(entry => String(entry.id) === companyId);

  const { data: catalogData, isLoading: catalogLoading, refetch: refreshCatalog } = useQuery({
    queryKey: ["/api/contract-lines", companyId],
    queryFn: () => readJson("/api/contract-lines", companyId), enabled: !!companyId,
  });
  const families = catalogData?.families ?? [];
  const { data: assignedRows = [], isLoading: assignedLoading, refetch: refreshLines } = useQuery<AssignedLine[]>({
    queryKey: ["/api/contract-lines/companies", companyId, "lines"],
    queryFn: () => readJson(`/api/contract-lines/companies/${companyId}/lines`, companyId), enabled: !!companyId,
  });
  const assignedLines = useMemo(() => Array.from(new Map(assignedRows.map(row => [row.id, row])).values()), [assignedRows]);
  const activeLines = assignedLines.filter(line => line.active && families.some((family: any) => family.id === line.familyId && family.active));
  const selectedLine = activeLines.find(line => String(line.id) === lineId) ?? activeLines[0];
  const { data: products = [], isLoading: productsLoading } = useQuery<any[]>({
    queryKey: ["/api/products", "contract-composition", companyId],
    queryFn: () => readJson("/api/products", companyId), enabled: !!companyId,
  });
  const visibleProducts = products.filter((product: any) => product.active && !product.empresaId);
  const { data: history = [], refetch: refreshHistory } = useQuery<any[]>({
    queryKey: ["/api/contract-lines/companies", companyId, "lines", selectedLine?.id, "compositions"],
    queryFn: () => readJson(`/api/contract-lines/companies/${companyId}/lines/${selectedLine!.id}/compositions`, companyId),
    enabled: !!companyId && !!selectedLine?.id,
  });
  const canManageCatalog = ["MASTER", "ADMIN", "DIRECTOR", "DEVELOPER"].includes(user?.role ?? "");

  const request = async (url: string, method: string, body?: unknown) => {
    const response = await fetchWithAuth(url, {
      method,
      headers: { "Content-Type": "application/json", ...(companyId ? { "X-Empresa-Id": companyId } : {}) },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error?.message ?? result?.message ?? "Não foi possível salvar.");
    return result;
  };
  const notifyError = (error: unknown) => toast({ title: "Operação não concluída", description: error instanceof Error ? error.message : "Tente novamente.", variant: "destructive" });
  const invalidateCatalog = async () => {
    await queryClient.invalidateQueries({ queryKey: ["/api/contract-lines", companyId] });
    await refreshLines();
  };
  const addCompositionItem = () => {
    const productId = Number(newItem.productId), quantity = Number(newItem.quantity);
    if (!productId || !Number.isFinite(quantity) || quantity <= 0) return;
    setDraftItems(current => current.some(item => item.productId === productId) ? current : [...current, { productId, quantity }]);
    setNewItem({ productId: "", quantity: "1" });
  };
  const saveDraft = async () => {
    if (!selectedLine?.id || !draftItems.length) return;
    setSaving(true);
    try {
      const body = { weekStart, items: draftItems };
      if (draftId) await request(`/api/contract-lines/companies/${companyId}/compositions/${draftId}`, "PUT", body);
      else {
        const created = await request(`/api/contract-lines/companies/${companyId}/lines/${selectedLine.id}/compositions`, "POST", body);
        setDraftId(created.id);
      }
      await refreshHistory();
      toast({ title: "Rascunho salvo", description: `${company?.companyName} · ${selectedLine.name} · ${weekStart}` });
    } catch (error) { notifyError(error); }
    finally { setSaving(false); }
  };
  const publishDraft = async () => {
    if (!draftId) return;
    setSaving(true);
    try {
      await request(`/api/contract-lines/companies/${companyId}/compositions/${draftId}/publish`, "POST");
      setDraftId(null); setDraftItems([]); await refreshHistory();
      toast({ title: "Composição publicada", description: `Versão registrada para ${company?.companyName} · ${selectedLine?.name} · ${weekStart}.` });
    } catch (error) { notifyError(error); }
    finally { setSaving(false); }
  };
  const loadDraft = (entry: any) => {
    setWeekStart(String(entry.weekStart).slice(0, 10)); setDraftId(entry.id);
    setDraftItems(entry.items.map((item: any) => ({ productId: item.productId, quantity: Number(item.quantity) })));
  };
  const createFamily = async () => {
    try {
      await request("/api/contract-lines/families", "POST", { code: newFamily.code.trim().toUpperCase().replace(/\s+/g, "_"), name: newFamily.name.trim() });
      setNewFamily({ code: "", name: "" }); await invalidateCatalog();
    } catch (error) { notifyError(error); }
  };
  const createLine = async () => {
    if (!familyId) return;
    try {
      await request("/api/contract-lines/lines", "POST", { familyId: Number(familyId), name: newLineName.trim() || undefined });
      setNewLineName(""); await invalidateCatalog();
    } catch (error) { notifyError(error); }
  };
  const editFamily = async (family: any) => {
    const name = window.prompt("Nome da família", family.name);
    if (name == null || !name.trim()) return;
    try { await request(`/api/contract-lines/families/${family.id}`, "PATCH", { name: name.trim() }); await invalidateCatalog(); }
    catch (error) { notifyError(error); }
  };
  const toggleFamily = async (family: any) => {
    try { await request(`/api/contract-lines/families/${family.id}`, "PATCH", { active: !family.active }); await invalidateCatalog(); }
    catch (error) { notifyError(error); }
  };
  const editLine = async (line: any) => {
    const name = window.prompt("Nome da linha", line.name);
    if (name == null || !name.trim()) return;
    try { await request(`/api/contract-lines/lines/${line.id}`, "PATCH", { name: name.trim() }); await invalidateCatalog(); }
    catch (error) { notifyError(error); }
  };
  const toggleLine = async (line: any) => {
    try { await request(`/api/contract-lines/lines/${line.id}`, "PATCH", { active: !line.active }); await invalidateCatalog(); }
    catch (error) { notifyError(error); }
  };

  const loading = catalogLoading || assignedLoading || productsLoading;
  return <main className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
    <header><h1 className="text-2xl font-bold">Programação semanal de produção contratual</h1><p className="text-muted-foreground">A composição é independente por empresa, linha e semana. A quantidade da fruta é definida para cada unidade comercial da linha.</p></header>
    <section className="rounded-xl border p-4">
      <label className="text-sm font-medium">Empresa contratual
        <select className="block w-full max-w-xl border rounded p-2 mt-1" value={companyId} onChange={event => {
          setCompanyId(event.target.value); setLineId(""); setDraftId(null); setDraftItems([]);
        }}><option value="">Selecione a empresa</option>{companies.map(entry => <option key={entry.id} value={entry.id}>{entry.companyName}</option>)}</select>
      </label>
      {!companyId && <p className="mt-3 text-sm text-muted-foreground">Selecione uma empresa para consultar somente as linhas vinculadas a ela.</p>}
    </section>
    {canManageCatalog && companyId && <section className="rounded-xl border p-4 space-y-3">
      <h2 className="font-semibold">Catálogo de famílias e linhas</h2>
      <p className="text-sm text-muted-foreground">As linhas são nomes comerciais. A numeração apenas diferencia linhas; não determina fruta, receita ou quantidade.</p>
      <div className="grid md:grid-cols-3 gap-2">
        <input className="border rounded p-2" placeholder="Código da família" value={newFamily.code} onChange={e => setNewFamily(v => ({ ...v, code: e.target.value }))}/>
        <input className="border rounded p-2" placeholder="Nome da nova família" value={newFamily.name} onChange={e => setNewFamily(v => ({ ...v, name: e.target.value }))}/>
        <button className="border rounded p-2 flex justify-center gap-2" onClick={createFamily}><Plus size={16}/>Criar família</button>
      </div>
      <div className="grid md:grid-cols-3 gap-2">
        <select className="border rounded p-2" value={familyId} onChange={e => setFamilyId(e.target.value)}><option value="">Selecione família</option>{families.map((family: any) => <option key={family.id} value={family.id}>{family.name}</option>)}</select>
        <input className="border rounded p-2" placeholder="Nome opcional da linha" value={newLineName} onChange={e => setNewLineName(e.target.value)}/>
        <button className="border rounded p-2 flex justify-center gap-2" onClick={createLine}><Plus size={16}/>Criar próxima linha</button>
      </div>
      <div className="flex flex-wrap gap-2">{families.map((family: any) => <span key={family.id} className="border rounded-full px-3 py-1 text-sm">{family.name} · {family.active ? "Ativa" : "Inativa"}<button className="underline ml-2" onClick={() => editFamily(family)}>Renomear</button><button className="underline ml-2" onClick={() => toggleFamily(family)}>{family.active ? "Desativar" : "Ativar"}</button></span>)}</div>
      <div className="flex flex-wrap gap-2">{(catalogData?.lines ?? []).map((line: any) => <span key={line.id} className="border rounded-full px-3 py-1 text-sm">{families.find((family: any) => family.id === line.familyId)?.name} · {line.name} · {line.active ? "Ativa" : "Inativa"}<button className="underline ml-2" onClick={() => editLine(line)}>Renomear</button><button className="underline ml-2" onClick={() => toggleLine(line)}>{line.active ? "Desativar" : "Ativar"}</button></span>)}</div>
    </section>}
    {companyId && <section className="rounded-xl border p-4 space-y-4">
      <div className="grid md:grid-cols-3 gap-3">
        <label className="text-sm">Semana (segunda-feira)<input type="date" className="block w-full border rounded p-2 mt-1" value={weekStart} onChange={event => { setWeekStart(event.target.value); setDraftId(null); setDraftItems([]); }}/></label>
        <label className="text-sm">Linha vinculada ao escopo<select className="block w-full border rounded p-2 mt-1" value={selectedLine?.id ?? ""} onChange={event => { setLineId(event.target.value); setDraftId(null); setDraftItems([]); }}><option value="">Selecione</option>{activeLines.map(line => <option key={line.id} value={line.id}>{line.familyName} · {line.name}</option>)}</select></label>
        <button className="self-end border rounded p-2 flex items-center justify-center gap-2" onClick={() => { refreshCatalog(); refreshLines(); refreshHistory(); }}><RefreshCw size={16}/>Atualizar</button>
      </div>
      {loading && <p className="text-sm text-muted-foreground">Carregando dados da empresa…</p>}
      {!loading && !assignedRows.length && <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">Nenhuma linha está vinculada aos escopos desta empresa. O administrador deve associar as linhas no cadastro do escopo contratual.</p>}
      {selectedLine && <div className="rounded-lg bg-muted/40 p-3 space-y-3">
        <h2 className="font-semibold">{company?.companyName} · {selectedLine.name} · semana {weekStart}</h2>
        <div className="rounded border bg-white p-2 text-sm"><strong>Escopos vinculados:</strong> {assignedRows.filter(line => line.id === selectedLine.id).map(line => `${line.dayOfWeek}: ${line.scopeQuantity} ${line.scopeProductName ?? "unidades"}`).join(" · ")}</div>
        <p className="text-xs text-muted-foreground">Informe quanto de cada fruta compõe 1 unidade comercial desta linha. A produção multiplica esse valor pela quantidade real do pedido, mantendo a unidade cadastrada da fruta.</p>
        <div className="grid md:grid-cols-[1fr_180px_auto] gap-2">
          <select className="border rounded p-2" value={newItem.productId} onChange={event => setNewItem(value => ({ ...value, productId: event.target.value }))}><option value="">Selecione produto global ativo</option>{visibleProducts.map((product: any) => <option value={product.id} key={product.id}>{product.name} · {product.unit}</option>)}</select>
          <label className="text-xs">Quantidade por 1 unidade da linha<input type="number" min="0.001" step="0.001" className="block w-full border rounded p-2" value={newItem.quantity} onChange={event => setNewItem(value => ({ ...value, quantity: event.target.value }))}/></label>
          <button className="border rounded px-4 self-end h-10 flex items-center justify-center gap-2" onClick={addCompositionItem}><Plus size={16}/>Adicionar fruta</button>
        </div>
        <div className="space-y-2">{draftItems.map((item, index) => {
          const product = visibleProducts.find((entry: any) => entry.id === item.productId);
          return <div key={item.productId} className="grid grid-cols-[1fr_180px_auto] gap-2 items-center border rounded p-2"><span>{product?.name ?? `Produto #${item.productId}`} · {product?.unit}</span><input aria-label="Quantidade por unidade da linha" type="number" min="0.001" step="0.001" className="border rounded p-1" value={item.quantity} onChange={event => setDraftItems(rows => rows.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: Number(event.target.value) } : row))}/><button className="underline text-red-600" onClick={() => setDraftItems(rows => rows.filter((_, rowIndex) => rowIndex !== index))}>Remover</button></div>;
        })}</div>
        <div className="flex gap-2"><button disabled={saving || !draftItems.length} className="bg-green-700 text-white rounded px-4 py-2 flex items-center gap-2 disabled:opacity-50" onClick={saveDraft}><Save size={16}/>{draftId ? "Atualizar rascunho" : "Salvar rascunho"}</button><button disabled={saving || !draftId} className="bg-orange-600 text-white rounded px-4 py-2 flex items-center gap-2 disabled:opacity-50" onClick={publishDraft}><Send size={16}/>Publicar versão</button></div>
      </div>}
    </section>}
    {companyId && <section className="rounded-xl border p-4"><h2 className="font-semibold flex items-center gap-2 mb-3"><History size={17}/>Histórico de versões · {company?.companyName ?? ""} · {selectedLine?.name ?? ""}</h2>
      {history.length ? <div className="space-y-3">{history.map((entry: any) => <article key={entry.id} className="border rounded-lg p-3"><div className="flex justify-between gap-2"><strong>{String(entry.weekStart).slice(0, 10)} · versão {entry.version}</strong><span>{entry.status === "PUBLISHED" ? "Publicada" : "Rascunho"}</span></div><ul className="text-sm mt-2">{entry.items.map((item: any) => <li key={item.id}>{item.productName} · {item.quantity} {item.unit} por unidade da linha</li>)}</ul>{entry.status === "DRAFT" && <button className="underline text-primary mt-2" onClick={() => loadDraft(entry)}>Editar rascunho</button>}</article>)}</div> : <p className="text-muted-foreground text-sm">Nenhuma versão para esta empresa, linha e semana.</p>}
    </section>}
  </main>;
}
