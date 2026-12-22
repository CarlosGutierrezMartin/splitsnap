import { useCallback, useEffect, useState } from 'react';
import { Navbar } from './components/Navbar';
import { HomeView } from './components/HomeView';
import { CaptureView } from './components/CaptureView';
import { FrameView } from './components/FrameView';
import { ScanningView } from './components/ScanningView';
import { ReviewView } from './components/ReviewView';
import { SplitView } from './components/SplitView';
import { AssignView } from './components/AssignView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { RenameDialog } from './components/RenameDialog';
import { InstallPrompt } from './components/InstallPrompt';
import { TabBar, type Tab } from './components/TabBar';
import { OnboardingView, type GuideStep } from './components/OnboardingView';
import { SplashScreen } from './components/SplashScreen';
import { SettingsView } from './components/SettingsView';
import { DiagnosticsView, type ScanDiagnostics } from './components/DiagnosticsView';
import { Toast } from './components/Toast';
import { useReceipt } from './hooks/useReceipt';
import { useLanguage } from './contexts/LanguageContext';
import { loadOcrEngine, onOcrStatus, scanReceipt } from './ocr/engine';
import { scanWithFallback } from './ocr/scanWithFallback';
import { shareSummary } from './lib/share';
import {
  consumeInterruptedScan, describePhase, markScanFinished, markScanPhase, markScanStarted,
} from './lib/crashReport';
import { AppState, type ParsedItem, type Receipt } from './types';
import type { OcrStatus } from './ocr/types';

/** Paso de la guia que explica la pantalla en la que se pide ayuda. */
function guideStepFor(screen: AppState): GuideStep {
  switch (screen) {
    case AppState.REVIEW: return 'review';
    case AppState.SPLIT: return 'people';
    case AppState.ASSIGN: return 'pick';
    default: return 'scan';
  }
}

function App() {
  const { t, language } = useLanguage();
  const {
    receipt, history, loadingHistory, refreshHistory,
    createReceipt, openReceipt, closeReceipt, rename, replaceItems,
    addParticipant, removeParticipant, updateItemStates, discard, renameReceipt,
  } = useReceipt();

  const [screen, setScreen] = useState<AppState>(AppState.HOME);
  const [ocrStatus, setOcrStatus] = useState<OcrStatus>({ phase: 'idle', source: 'unknown' });
  const [scanError, setScanError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Receipt | null>(null);
  const [pendingRename, setPendingRename] = useState<Receipt | null>(null);
  // Si el escaneo anterior murio a mitad (normalmente porque el navegador
  // cerro la pestaña por memoria), se avisa en vez de aparecer en el inicio
  // como si no hubiera pasado nada.
  const [crashed] = useState(consumeInterruptedScan);
  // La preparacion para uso sin conexion es voluntaria: reutiliza la misma
  // carga del motor, asi que si luego se escanea ya esta todo listo.
  const [preparing, setPreparing] = useState(false);
  const [framing, setFraming] = useState<File | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [tab, setTab] = useState<Tab>('home');
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  // Datos del ultimo escaneo, para el banco de pruebas. Solo en memoria: no
  // tiene sentido guardar la foto en disco para esto.
  const [lastScan, setLastScan] = useState<ScanDiagnostics | null>(null);
  // La presentacion de arranque se ve una vez por sesion del navegador: en
  // un arranque en frio ambienta la espera, pero al volver de la camara o
  // tras recargar seria un peaje. Tampoco se muestra a quien pidio reducir
  // el movimiento, porque sin animacion solo seria una pantalla parada.
  const [splashDone, setSplashDone] = useState(() => {
    try {
      if (sessionStorage.getItem('splitn:splash') === '1') return true;
      sessionStorage.setItem('splitn:splash', '1');
    } catch { /* sin almacenamiento se ve en cada arranque */ }
    try {
      return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    } catch { return false; }
  });
  const [onboarded, setOnboarded] = useState(() => {
    try { return localStorage.getItem('splitn:onboarded') === '1'; } catch { return true; }
  });

  // La guia abierta desde el boton de ayuda, y por que paso empieza.
  const [help, setHelp] = useState<GuideStep | null>(null);

  useEffect(() => onOcrStatus(setOcrStatus), []);

  /**
   * El modelo pesa ~21 MB y solo se descarga la primera vez. Arrancarlo al
   * entrar en la pantalla de captura le da ventaja mientras la persona
   * encuadra la foto, en vez de hacerle esperar despues.
   */
  useEffect(() => {
    if (screen === AppState.CAPTURE) void loadOcrEngine().catch(() => undefined);
  }, [screen]);

  /**
   * La foto pasa primero por el encuadre. Recortar al ticket multiplica la
   * resolucion efectiva del detector y quita el fondo, que es de donde salen
   * la mayoria de las lineas basura.
   */
  const handleFileSelected = useCallback((file: File) => {
    setFraming(file);
    setScreen(AppState.FRAME);
  }, []);

  const handleScan = useCallback(
    async (file: Blob, original: Blob | null = null) => {
      setScreen(AppState.SCANNING);
      setScanError(null);
      setRechecking(false);

      markScanStarted();
      try {
        // Si la lectura del recorte no cuadra con el total impreso, se repite
        // con la foto original entera y se queda la que cuadre.
        const { image, output, parsed } = await scanWithFallback(
          file, original, scanReceipt, () => setRechecking(true),
        );

        markScanPhase('parse');
        const { items, detectedTotal, skewDegrees, diagnostics } = parsed;

        // Se guarda en memoria para el banco de pruebas. No va a disco: la
        // foto solo interesa mientras se revisa lo que se leyo de ella.
        setLastScan({ image, output, rows: diagnostics, skewDegrees });

        markScanPhase('render');
        createReceipt(items, { detectedTotal, skewDegrees });
        setScreen(AppState.REVIEW);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : String(err));
      } finally {
        setRechecking(false);
        markScanFinished();
      }
    },
    [createReceipt],
  );

  /** Salida de emergencia cuando el OCR falla: empezar a mano desde cero. */
  const startManualReceipt = useCallback(() => {
    createReceipt([], { detectedTotal: null });
    setScreen(AppState.REVIEW);
  }, [createReceipt]);

  const prepareOffline = useCallback(() => {
    setPreparing(true);
    void loadOcrEngine().catch(() => undefined).finally(() => setPreparing(false));
  }, []);

  const handleShare = useCallback(async () => {
    if (!receipt) return;
    const outcome = await shareSummary(receipt);
    if (outcome === 'copied') setToast(t.share.copied);
    else if (outcome === 'unavailable') setToast(t.share.unavailable);
  }, [receipt, t]);

  const goHome = useCallback(() => {
    closeReceipt();
    setAssigning(null);
    setScreen(AppState.HOME);
    setTab('home');
  }, [closeReceipt]);

  const changeTab = useCallback((next: Tab) => {
    setTab(next);
    setShowDiagnostics(false);
    if (next === 'scan') setScreen(AppState.CAPTURE);
    else if (next === 'home') setScreen(AppState.HOME);
  }, []);

  const clearAllData = useCallback(async () => {
    for (const stored of history) await discard(stored.id);
    await refreshHistory();
  }, [history, discard, refreshHistory]);

  const handleItemsChange = useCallback(
    (items: ParsedItem[]) => replaceItems(items),
    [replaceItems],
  );

  const back = (() => {
    switch (screen) {
      case AppState.CAPTURE:
        return () => setScreen(AppState.HOME);
      case AppState.FRAME:
        return () => { setFraming(null); setScreen(AppState.CAPTURE); };
      case AppState.REVIEW:
      case AppState.SPLIT:
        return goHome;
      case AppState.ASSIGN:
        return () => { setAssigning(null); setScreen(AppState.SPLIT); };
      default:
        return undefined;
    }
  })();

  if (!splashDone) return <SplashScreen onDone={() => setSplashDone(true)} />;

  if (!onboarded) {
    return (
      <OnboardingView
        onDone={() => {
          try { localStorage.setItem('splitn:onboarded', '1'); } catch { /* sin almacenamiento se repite */ }
          setOnboarded(true);
        }}
      />
    );
  }

  // Las pestañas solo tienen sentido en las pantallas de nivel superior: en
  // mitad de un reparto estorban y taparian los botones de abajo.
  const atTopLevel = screen === AppState.HOME || screen === AppState.CAPTURE;
  const showTabs = !showDiagnostics && (tab === 'settings' || atTopLevel);

  return (
    <div className="min-h-screen">
      <Navbar
        title={screen === AppState.HOME ? undefined : receipt?.name}
        onBack={back}
        onHelp={() => setHelp(guideStepFor(screen))}
        onEditTitle={receipt && screen !== AppState.HOME ? () => setPendingRename(receipt) : undefined}
      />

      <main>
        {screen === AppState.HOME && crashed && (
          <div className="mx-4 mt-4 rounded-xl bg-warn-bg p-3 text-sm text-warn">
            <p>{t.home.interruptedScan(describePhase(crashed.phase, language))}</p>
            {crashed.pixels !== undefined && (
              <p className="mt-1 text-xs opacity-80">
                {t.home.interruptedScanPhoto(Math.round(crashed.pixels / 1_000_000))}
              </p>
            )}
          </div>
        )}

        {tab === 'settings' && !showDiagnostics && (
          <SettingsView
            receiptCount={history.length}
            onClearData={() => void clearAllData()}
            onOpenDiagnostics={() => setShowDiagnostics(true)}
            hasDiagnostics={lastScan !== null}
          />
        )}

        {showDiagnostics && lastScan && (
          <DiagnosticsView data={lastScan} onClose={() => setShowDiagnostics(false)} />
        )}

        {tab !== 'settings' && !showDiagnostics && screen === AppState.HOME && (
          <HomeView
            history={history}
            loading={loadingHistory}
            onScan={() => setScreen(AppState.CAPTURE)}
            onPickFile={handleFileSelected}
            onOpen={(target) => { openReceipt(target); setScreen(AppState.SPLIT); }}
            onDelete={(id) => setPendingDelete(history.find((r) => r.id === id) ?? null)}
            onRename={setPendingRename}
            offline={ocrStatus.phase === 'ready' ? 'ready' : preparing ? 'downloading' : 'idle'}
            offlineProgress={
              ocrStatus.progress && ocrStatus.progress.total > 0
                ? ocrStatus.progress.loaded / ocrStatus.progress.total
                : null
            }
            onPrepareOffline={prepareOffline}
          />
        )}

        {tab !== 'settings' && !showDiagnostics && screen === AppState.CAPTURE && (
          <CaptureView onSelect={handleFileSelected} />
        )}

        {screen === AppState.FRAME && framing && (
          <FrameView
            file={framing}
            onConfirm={(framed) => { const original = framing; setFraming(null); void handleScan(framed, original); }}
            onCancel={() => { setFraming(null); setScreen(AppState.CAPTURE); }}
          />
        )}

        {screen === AppState.SCANNING && (
          <ScanningView
            status={ocrStatus}
            rechecking={rechecking}
            error={scanError}
            onRetry={() => { setScanError(null); setScreen(AppState.CAPTURE); }}
            onEnterManually={startManualReceipt}
          />
        )}

        {screen === AppState.REVIEW && receipt && (
          <ReviewView
            items={receipt.items}
            detectedTotal={receipt.detectedTotal}
            receiptName={receipt.name}
            skewDegrees={receipt.skewDegrees ?? 0}
            onChange={handleItemsChange}
            onRename={rename}
            onContinue={() => setScreen(AppState.SPLIT)}
          />
        )}

        {screen === AppState.SPLIT && receipt && (
          <SplitView
            receipt={receipt}
            onAddParticipant={addParticipant}
            onRemoveParticipant={removeParticipant}
            onAssign={(participantId) => { setAssigning(participantId); setScreen(AppState.ASSIGN); }}
            onUpdateItemStates={updateItemStates}
            onShare={handleShare}
          />
        )}

        {screen === AppState.ASSIGN && receipt && assigning && (
          <AssignView
            receipt={receipt}
            participantId={assigning}
            onSave={(itemStates) => {
              updateItemStates(itemStates);
              setAssigning(null);
              setScreen(AppState.SPLIT);
            }}
            onCancel={() => { setAssigning(null); setScreen(AppState.SPLIT); }}
          />
        )}
      </main>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={t.home.deleteTitle}
        description={t.home.deleteBody}
        confirmLabel={t.common.delete}
        destructive
        onConfirm={async () => {
          if (pendingDelete) await discard(pendingDelete.id);
          setPendingDelete(null);
          await refreshHistory();
        }}
        onCancel={() => setPendingDelete(null)}
      />

      <RenameDialog
        open={pendingRename !== null}
        title={t.review.receiptName}
        initialValue={pendingRename?.name ?? ''}
        placeholder={t.review.receiptNamePlaceholder}
        onSave={(name) => { if (pendingRename) void renameReceipt(pendingRename.id, name); }}
        onCancel={() => setPendingRename(null)}
      />

      {/* Encima de la pantalla y no en su lugar: pedir ayuda a mitad de elegir
          no puede perder lo que aun no se ha guardado. */}
      {help && <OnboardingView initialStep={help} asHelp onDone={() => setHelp(null)} />}

      <Toast message={toast} onDismiss={() => setToast(null)} />

      {showTabs && <TabBar active={tab} onChange={changeTab} />}

      {/* Solo en la pantalla de inicio: ofrecer instalar en mitad de un
          reparto taparia los botones de abajo. */}
      {screen === AppState.HOME && tab === 'home' && !showDiagnostics && <InstallPrompt />}
    </div>
  );
}

export default App;
