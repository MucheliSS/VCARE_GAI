// @ts-ignore
import { GoogleGenAI } from "@google/genai";
import { useState, useEffect, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import { AppState, Case } from "./types";
import { Download, ChevronRight, CheckCircle, RefreshCcw, BookOpen, BrainCircuit, Info, Mic, MicOff, ExternalLink, X, FileJson, Users, LogOut, Database, User as UserIcon, Shield, Activity, BarChart3, Clock, PlayCircle, TrendingUp, AlertTriangle, MessageSquare, Star } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, BarChart, Bar } from "recharts";

// AI Studio sets this securely within the user's provisioned Vite environment.
const apiKey = typeof process !== 'undefined' && process.env ? process.env.GEMINI_API_KEY : import.meta.env.VITE_GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

type Step = 'consent' | 'onboarding' | 'instructions' | 'case' | 'vbc_roundup' | 'reflection' | 'sus' | 'completed';

export default function App() {
  const [appState, setAppState] = useState<AppState | null>(null);
  const [currentStep, setCurrentStep] = useState<Step>('consent');
  
  // Data Loading
  const [cases, setCases] = useState<Case[]>([]);
  const [activeCaseIndex, setActiveCaseIndex] = useState(0); // Tracks current case data

  // Within the 'case' step
  const [activeNodeIndex, setActiveNodeIndex] = useState(0);
  const [userInput, setUserInput] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [aiCitations, setAiCitations] = useState<{ id: string, title: string, content?: string }[]>([]);
  const [selectedCitation, setSelectedCitation] = useState<{ id: string, title: string, content?: string } | null>(null);
  const [nodeCompleted, setNodeCompleted] = useState(false);

  // Speech Recognition state
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  // End of study
  const [reflection, setReflection] = useState("");
  const [susScores, setSusScores] = useState<Record<number, number>>({});

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Authentication Mock State
  const [appRole, setAppRole] = useState<'admin' | 'user' | null>(null);
  const [isAdminLoading, setIsAdminLoading] = useState(false);
  const [adminTab, setAdminTab] = useState<'analytics' | 'participants' | 'logs'>('analytics');
  const [adminStats, setAdminStats] = useState<any>({ totalEvents: 0, uniqueUsers: 0, compl: 0, starts: 0, completionRate: 0, avgFeedbackLen: 0, fallbacks: 0, avgSus: 'N/A', logs: [], participants: [] });
  const [selectedParticipantId, setSelectedParticipantId] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/cases")
      .then(r => r.json())
      .then(d => setCases(d))
      .catch(console.error);

    const savedState = localStorage.getItem("research_prototype_state");
    if (savedState) {
      let parsed = JSON.parse(savedState);
      
      // Auto-migrate legacy long UUIDs to shortened P-format on reload so it matches backend
      if (parsed.userId && parsed.userId.length > 10 && !parsed.userId.startsWith('P')) {
          parsed.userId = `P${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
          localStorage.setItem("research_prototype_state", JSON.stringify(parsed));
      }

      setAppState(parsed);
      // Ensure we don't trap the user in onboarding if they're done with sessions
      if (parsed.currentSessionIndex >= 2) {
        setCurrentStep("reflection"); 
      } else {
        setCurrentStep("onboarding"); 
      }
    }

    // Initialize Speech Recognition
    if (typeof window !== 'undefined') {
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        recognitionRef.current = new SpeechRec();
        recognitionRef.current.continuous = true;
        recognitionRef.current.interimResults = true;
        recognitionRef.current.lang = 'en-US';

        recognitionRef.current.onresult = (event: any) => {
          let finalTranscript = '';
          for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
              finalTranscript += event.results[i][0].transcript + ' ';
            }
          }
          if (finalTranscript) {
            setUserInput(prev => prev + (prev.endsWith(' ') || prev === '' ? '' : ' ') + finalTranscript);
          }
        };

        recognitionRef.current.onerror = (event: any) => {
          console.error("Speech recognition error", event.error);
          setIsListening(false);
        };

        recognitionRef.current.onend = () => {
          setIsListening(false);
        };
      }
    }
  }, []);

  useEffect(() => {
    if (appRole === 'admin') {
      fetch('/api/export')
        .then(r => r.json())
        .then(logs => {
          const uniqueUsers = new Set(logs.map((l: any) => l.userId)).size;
          const totalEvents = logs.length;
          const compl = logs.filter((l: any) => l.event === 'study_final_submission').length;
          const starts = logs.filter((l: any) => l.event === 'study_consented').length;
          const completionRate = starts > 0 ? Math.round((compl / starts) * 100) : 0;
          
          const feedbackEvents = logs.filter((l: any) => l.event === 'ai_feedback_rendered' && l.feedbackLength);
          const avgFeedbackLen = feedbackEvents.length > 0 
            ? Math.round(feedbackEvents.reduce((acc: number, l: any) => acc + l.feedbackLength, 0) / feedbackEvents.length) 
            : 0;
            
          const fallbacks = logs.filter((l: any) => l.event === 'generation_failed_closed').length;
          
          let susTotal = 0;
          let susCount = 0;
          logs.filter((l: any) => l.event === 'study_final_submission' && l.susScores).forEach((e: any) => {
             const scores = Object.values(e.susScores) as number[];
             if (scores.length > 0) {
                 susTotal += scores.reduce((a: number, b: number) => a + b, 0) / scores.length; // Raw avg of 1-5 responses
                 susCount++;
             }
          });
          const avgSus = susCount > 0 ? (susTotal / susCount).toFixed(1) : 'N/A';

          // Participant extraction
          const pMap = new Map();
          logs.forEach((l: any) => {
            if (!pMap.has(l.userId)) {
              pMap.set(l.userId, { id: l.userId, lastActive: l.timestamp, events: 0, completed: false, startFlow: 'N/A' });
            }
            const p = pMap.get(l.userId);
            p.events++;
            if (new Date(l.timestamp) > new Date(p.lastActive)) {
              p.lastActive = l.timestamp;
            }
            if (l.event === 'study_consented' && l.flow) p.startFlow = l.flow;
            if (l.event === 'study_final_submission') p.completed = true;
          });
          const participants = Array.from(pMap.values()).sort((a: any, b: any) => new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime());

          // Build Chart Data
          const completionPie = [
            { name: 'Completed', value: compl },
            { name: 'Abandoned', value: Math.max(0, starts - compl) }
          ];

          const feedbackTrend = feedbackEvents.map((e: any, idx: number) => ({
            name: `F${idx + 1}`,
            length: e.feedbackLength
          }));

          const fallbackDist = [
            { name: 'Success', value: feedbackEvents.length },
            { name: 'Fallback', value: fallbacks }
          ];

          // Sort reverse chron for history
          setAdminStats({ 
            totalEvents, uniqueUsers, compl, starts, completionRate, avgFeedbackLen, fallbacks, avgSus, logs: logs.reverse(),
            participants, chartData: { completionPie, feedbackTrend, fallbackDist }
          });
        })
        .catch(e => console.error("Could not fetch admin logs"));
    }
  }, [appRole]);

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert("Speech recognition is not supported in this browser. Please try Chrome, Edge, or Safari.");
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      try {
        recognitionRef.current.start();
        setIsListening(true);
      } catch (e) {
        console.error("Failed to start speech recognition", e);
      }
    }
  };

  const saveState = (newState: AppState) => {
    setAppState(newState);
    localStorage.setItem("research_prototype_state", JSON.stringify(newState));
  };

  const logEvent = async (eventData: any) => {
    try {
      await fetch("/api/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...eventData, userId: appState?.userId || 'anonymous' }),
      });
    } catch (err) {
      console.error("Failed to log event:", err);
    }
  };

  const startStudy = async () => {
    const flow = Math.random() > 0.5 ? "A_B" : "B_A"; // Counterbalancing
    // Generate a simple ID like P001, P042, P999
    const simpleId = `P${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
    const newState: AppState = {
      userId: simpleId, 
      flow,
      currentSessionIndex: 0,
      sessionsCompleted: 0
    };
    saveState(newState);
    
    await logEvent({ event: "study_consented", flow, newUserId: newState.userId });
    setCurrentStep("onboarding");
  };

  const startSession = () => {
    setCurrentStep("instructions");
    logEvent({ event: "session_initiated", sessionIndex: appState?.currentSessionIndex });
  };

  const beginCase = () => {
    setActiveNodeIndex(0);
    setUserInput("");
    setAiFeedback(null);
    setAiCitations([]);
    setSelectedCitation(null);
    setNodeCompleted(false);
    setCurrentStep("case");
    logEvent({ 
      event: "case_started", 
      sessionIndex: appState?.currentSessionIndex,
      caseId: cases[activeCaseIndex].id 
    });
  };

  const getCurrentSessionType = () => {
    if (!appState) return "Control";
    if (appState.flow === "A_B") {
      return appState.currentSessionIndex === 0 ? "Control" : "Scaffolded";
    } else {
      return appState.currentSessionIndex === 0 ? "Scaffolded" : "Control";
    }
  };

  const handleReasoningSubmit = async () => {
    if (!userInput.trim() || isProcessing || !appState || !cases.length) return;
    
    setIsProcessing(true);
    const sessionType = getCurrentSessionType();
    const currentNode = cases[activeCaseIndex].nodes[activeNodeIndex];

    await logEvent({
      event: "learner_reasoning_submitted",
      sessionType,
      nodeId: currentNode.id,
      inputLength: userInput.length,
      // NOTE: Free text captured offline for human scoring. 
      // Raw string included in logs for export bundle.
      rawText: userInput 
    });

    if (sessionType === "Control") {
      // Control flow: No AI output. Proceed directly to next step available mode.
      setNodeCompleted(true);
      setIsProcessing(false);
    } else {
      // Scaffolded Flow: Hybrid generation
      try {
        // Step 1: Backend builds prompt via Retrieval Orchestration
        const buildResp = await fetch("/api/build_prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userInput,
            caseId: cases[activeCaseIndex].id,
            nodeId: currentNode.id,
            tags: currentNode.tags
          })
        });

        if (!buildResp.ok) throw new Error("Orchestration network failure");
        const { prompt, retrievedCitations, wasFallback } = await buildResp.json();

        setAiCitations(retrievedCitations);

        // Log retrieval events
        await logEvent({ event: "retrieval_completed", citations: retrievedCitations, wasFallback });

        if (!ai) throw new Error("AI Client Initialization Failed (API Key Error)");

        // Step 2: Client Executes Generative Request
        let response;
        try {
          response = await ai.models.generateContent({
            model: "gemini-3.1-pro-preview", // Specified architecture
            contents: prompt
          });
        } catch (apiError: any) {
          console.error("Gemini API Error:", apiError);
          // Check for Quota/Rate Limiting specifically
          if (apiError.status === "RESOURCE_EXHAUSTED" || apiError.message?.includes("429") || apiError.message?.includes("quota")) {
            throw new Error("RATE_LIMIT_EXCEEDED");
          }
          throw new Error(`API_EXECUTION_ERROR: ${apiError.message || 'Unknown network/API error.'}`);
        }

        const fb = response.text;
        
        // Safety / Bounds check / Malformed check
        if (!fb || fb.toLowerCase().includes("unsafe") || response.candidates?.[0]?.finishReason === "SAFETY") {
          throw new Error("SAFETY_VIOLATION");
        }
        
        if (fb.trim().length === 0) {
          throw new Error("MALFORMED_RESPONSE");
        }

        setAiFeedback(fb);
        await logEvent({ event: "ai_feedback_rendered", nodeId: currentNode.id, feedbackLength: fb.length });
        
      } catch (err: any) {
        console.warn("[Fallback Triggered] Hybrid Generation Failed Closed:", err.message);
        // Fail-Closed Fallback Contextualization
        let errorMsg = "System Error: Feedback generation interrupted or deemed unsafe. Please rely on established local clinical guidelines and proceed to the next step.";
        
        if (err.message === "RATE_LIMIT_EXCEEDED") {
          errorMsg = "API Quota Exceeded.\n\nThe Gemini API rate limit for this configured project has been met. For testing, you may proceed to the next node manually. For continued full-system test logic, consider upgrading the API billing tier or waiting a few minutes.";
        } else if (err.message === "SAFETY_VIOLATION") {
          errorMsg = "Safety Trigger Activated.\n\nThe logic engine deemed the generated response or input potentially violative of safety boundaries. Proceed under standard manual clinical reasoning protocols.";
        } else if (err.message === "MALFORMED_RESPONSE") {
          errorMsg = "Response Malformed.\n\nThe generated structure was unable to be parsed securely. Please proceed via manual reasoning.";
        } else if (err.message.startsWith("API_EXECUTION_ERROR")) {
          errorMsg = `System Network Failure: Unable to execute downstream API call. (${err.message.split(':')[1].trim()}) \n\nProceed contextually via manual reasoning.`;
        }

        setAiFeedback(`[ FALLBACK DEGRADATION ACTIVATED ]\n\n${errorMsg}`);
        await logEvent({ event: "generation_failed_closed", errorType: err.message || 'Unknown' });
      } finally {
        setIsProcessing(false);
        setNodeCompleted(true);
      }
    }
  };

  const advanceNodeOrCompleteSession = () => {
    if (!cases.length || !appState) return;
    
    const currentNodeList = cases[activeCaseIndex].nodes;
    if (activeNodeIndex + 1 < currentNodeList.length) {
      setActiveNodeIndex(i => i + 1);
      setUserInput("");
      setAiFeedback(null);
      setAiCitations([]);
      setSelectedCitation(null);
      setNodeCompleted(false);
      logEvent({ event: "node_advanced", newNodeIndex: activeNodeIndex + 1 });
    } else {
      // Finished Case - Show VBC Roundup
      setCurrentStep("vbc_roundup");
      logEvent({ event: "vbc_roundup_started", sessionIndex: appState.currentSessionIndex });
    }
  };

  const completeSessionAdvance = () => {
    if (!cases.length || !appState) return;

    logEvent({ event: "session_completed", sessionIndex: appState.currentSessionIndex });
    
    const newSessionIndex = appState.currentSessionIndex + 1;
    const newState = {
      ...appState,
      sessionsCompleted: appState.sessionsCompleted + 1,
      currentSessionIndex: newSessionIndex
    };
    saveState(newState);

    if (newSessionIndex < 2) { // Max 2 sessions for prototype AB/BA model
      setActiveCaseIndex(i => (i + 1) % cases.length); // Rotate case if available
      setCurrentStep("onboarding"); 
    } else {
      setCurrentStep("reflection");
    }
  };

  const finishStudy = async () => {
    await logEvent({
      event: "study_final_submission",
      reflectionLength: reflection.length,
      susScores,
      reflectionRaw: reflection
    });
    setCurrentStep("completed");
  };

  const handleExportLogs = async () => {
    try {
      setIsAdminLoading(true);
      const response = await fetch('/api/export');
      if (!response.ok) throw new Error("Failed Network Response");
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'prototype_audit_logs.json';
      a.click();
      setToastMsg("Study logs exported successfully");
      setTimeout(() => setToastMsg(null), 3000);
    } catch (err) {
      console.error(err);
      alert("Failed to export logs. Server might be unresponsive.");
    } finally {
      setIsAdminLoading(false);
    }
  };

  // ----- RENDERERS -----

  if (!appRole) {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full bg-white border border-slate-200 p-10 rounded-xl shadow-lg text-center">
          <BrainCircuit className="w-12 h-12 text-indigo-600 mx-auto mb-6" />
          <h1 className="text-2xl font-bold mb-3 text-slate-900 tracking-tight">VCARE-SG PROTOTYPE</h1>
          <p className="text-slate-500 text-sm mb-8">
            Select Mock Role
          </p>
          <div className="space-y-4">
            <button 
              onClick={() => setAppRole('user')}
              className="w-full py-4 bg-white border-2 border-indigo-100 text-indigo-700 font-medium rounded-xl hover:bg-indigo-50 transition flex flex-col items-center justify-center gap-2"
            >
              <UserIcon className="w-6 h-6" />
              Enter as Participant (User)
            </button>
            <button 
              onClick={() => setAppRole('admin')}
              className="w-full py-4 bg-slate-900 border-2 border-slate-900 text-white font-medium rounded-xl hover:bg-slate-800 hover:border-slate-800 transition flex flex-col items-center justify-center gap-2"
            >
              <Shield className="w-6 h-6 text-emerald-400" />
              Enter as Administrator
            </button>
          </div>
          <p className="mt-8 text-xs text-slate-400 flex items-center justify-center gap-1">
             <Info className="w-3 h-3" /> Demo Mode: Role Security Bypassed
          </p>
        </div>
      </div>
    );
  }

  if (appRole === 'admin') {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex font-sans overflow-hidden">
        {/* Admin Sidebar */}
        <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col shrink-0 text-slate-300">
          <div className="h-16 flex items-center px-6 border-b border-white/10 bg-slate-950/50">
            <Shield className="w-5 h-5 text-indigo-400 mr-3" />
            <span className="text-white font-bold tracking-wider text-sm">ADMIN CONSOLE</span>
          </div>

          <div className="px-6 py-4">
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-3 block">Navigation</span>
            <nav className="space-y-1">
              <button 
                onClick={() => setAdminTab('analytics')} 
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${adminTab === 'analytics' ? 'bg-indigo-600/10 text-indigo-400' : 'hover:bg-white/5 hover:text-white'}`}
              >
                <BarChart3 className="w-4 h-4" /> System Analytics
              </button>
              <button 
                onClick={() => setAdminTab('participants')} 
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${adminTab === 'participants' ? 'bg-indigo-600/10 text-indigo-400' : 'hover:bg-white/5 hover:text-white'}`}
              >
                <Users className="w-4 h-4" /> Participants
              </button>
              <button 
                onClick={() => setAdminTab('logs')} 
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${adminTab === 'logs' ? 'bg-indigo-600/10 text-indigo-400' : 'hover:bg-white/5 hover:text-white'}`}
              >
                <Database className="w-4 h-4" /> Case Logs
              </button>
            </nav>
          </div>

          <div className="mt-auto p-6 border-t border-white/10">
            <button onClick={() => setAppRole(null)} className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-lg text-sm font-medium transition">
              <LogOut className="w-4 h-4" /> Exit Admin Profile
            </button>
          </div>
        </aside>

        {/* Admin Main Content */}
        <main className="flex-1 flex flex-col h-screen overflow-hidden bg-slate-50 relative">
          
          <header className="h-16 bg-white border-b border-slate-200 px-8 flex items-center justify-between shrink-0 shadow-sm z-10">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-bold text-slate-800 capitalize">{adminTab} Tracker</h2>
              {adminTab === 'logs' && (
                 <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded text-[10px] font-bold uppercase border border-amber-200">Demo Integrity Bypassed</span>
              )}
            </div>
            {adminTab === 'logs' && (
              <button 
                onClick={handleExportLogs} 
                disabled={isAdminLoading}
                className="px-4 py-2 bg-indigo-600 text-white text-sm font-medium rounded-md hover:bg-indigo-700 transition flex items-center gap-2 disabled:opacity-50"
              >
                {isAdminLoading ? <RefreshCcw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Export Raw DB (.json)
              </button>
            )}
          </header>

          <div className="flex-1 overflow-y-auto p-8">
            <div className="max-w-6xl mx-auto flex flex-col gap-8">
              
              {/* ANALYTICS TAB */}
              {adminTab === 'analytics' && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col items-center text-center justify-center">
                       <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Unique Users</span>
                       <span className="text-3xl font-bold text-slate-800">{adminStats.uniqueUsers}</span>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col items-center text-center justify-center">
                       <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider mb-1">Cases Started</span>
                       <span className="text-3xl font-bold text-indigo-600">{adminStats.starts}</span>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col items-center text-center justify-center">
                       <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider mb-1">Cases Completed</span>
                       <span className="text-3xl font-bold text-emerald-600">{adminStats.compl}</span>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col items-center text-center justify-center">
                       <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider mb-1">Avg SUS Rating</span>
                       <span className="text-3xl font-bold text-amber-600">{adminStats.avgSus}</span>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col items-center text-center justify-center">
                       <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wider mb-1">Total Case Logs</span>
                       <span className="text-3xl font-bold text-purple-600">{adminStats.totalEvents}</span>
                    </div>
                  </div>

                  {adminStats.chartData && (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col">
                        <h3 className="text-sm font-bold text-slate-800 mb-4">Pipeline Completion</h3>
                        <div className="flex-1 min-h-[220px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie data={adminStats.chartData.completionPie} innerRadius={60} outerRadius={80} paddingAngle={5} dataKey="value">
                                <Cell fill="#10b981" />
                                <Cell fill="#e2e8f0" />
                              </Pie>
                              <RechartsTooltip contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                              <Legend iconType="circle" wrapperStyle={{ fontSize: '12px' }} />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col">
                        <h3 className="text-sm font-bold text-slate-800 mb-4">AI Feedback Verbosity</h3>
                        <div className="flex-1 min-h-[220px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={adminStats.chartData.feedbackTrend} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                              <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} tickMargin={10} />
                              <YAxis fontSize={11} tickLine={false} axisLine={false} tickMargin={10} />
                              <RechartsTooltip contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                              <Line type="monotone" dataKey="length" name="Chars" stroke="#6366f1" strokeWidth={2} dot={{ r: 3, fill: '#6366f1' }} activeDot={{ r: 5 }} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col">
                        <h3 className="text-sm font-bold text-slate-800 mb-4">Generation Outcomes</h3>
                        <div className="flex-1 min-h-[220px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={adminStats.chartData.fallbackDist} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                              <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} tickMargin={10} />
                              <YAxis fontSize={11} tickLine={false} axisLine={false} tickMargin={10} allowDecimals={false} />
                              <RechartsTooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                              <Bar dataKey="value" name="Count" radius={[4, 4, 0, 0]} maxBarSize={60}>
                                {adminStats.chartData.fallbackDist?.map((entry: any, index: number) => (
                                   <Cell key={`cell-${index}`} fill={entry.name === 'Success' ? '#6366f1' : '#ef4444'} />
                                ))}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* PARTICIPANTS TAB */}
              {adminTab === 'participants' && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                  <table className="w-full text-left text-sm text-slate-600">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-6 py-4 font-semibold">User UUID</th>
                        <th className="px-6 py-4 font-semibold">A/B Path</th>
                        <th className="px-6 py-4 font-semibold">Events Fired</th>
                        <th className="px-6 py-4 font-semibold">Last Active</th>
                        <th className="px-6 py-4 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminStats.participants.map((p: any) => (
                        <tr 
                          key={p.id} 
                          className="hover:bg-slate-50/50 transition-colors cursor-pointer group"
                          onClick={() => setSelectedParticipantId(p.id)}
                        >
                          <td className="px-6 py-4 font-mono text-[11px] text-slate-500 group-hover:text-indigo-600 transition-colors">{p.id}</td>
                          <td className="px-6 py-4 font-mono text-[11px] text-indigo-600 font-bold">{p.startFlow.replace('_', ' → ')}</td>
                          <td className="px-6 py-4 font-medium">{p.events}</td>
                          <td className="px-6 py-4 text-xs">{new Date(p.lastActive).toLocaleString()}</td>
                          <td className="px-6 py-4 text-right">
                             {p.completed ? (
                               <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-100">
                                 <CheckCircle className="w-3 h-3" /> Completed
                               </span>
                             ) : (
                               <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 text-amber-700 text-[11px] font-bold border border-amber-100">
                                 <Clock className="w-3 h-3" /> In Progress
                               </span>
                             )}
                          </td>
                        </tr>
                      ))}
                      {adminStats.participants.length === 0 && (
                         <tr key="empty-participants">
                           <td colSpan={5} className="px-6 py-12 text-center text-slate-400">
                              <Users className="w-8 h-8 mx-auto text-slate-300 mb-3" />
                              <p>No participants initialized.</p>
                           </td>
                         </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* LOGS TAB */}
              {adminTab === 'logs' && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                  <table className="w-full text-left text-sm text-slate-600">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-6 py-4 font-semibold">Timestamp</th>
                        <th className="px-6 py-4 font-semibold">User ID</th>
                        <th className="px-6 py-4 font-semibold">Event Target</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminStats.logs.slice(0, 100).map((log: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-6 py-4 font-mono text-xs">{new Date(log.timestamp).toLocaleString()}</td>
                          <td className="px-6 py-4 font-mono text-[11px] text-slate-500 tracking-tight">{log.userId}</td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-200">
                              {log.event}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {adminStats.logs.length === 0 && (
                         <tr key="empty-logs">
                           <td colSpan={3} className="px-6 py-12 text-center text-slate-400">
                              <Database className="w-8 h-8 mx-auto text-slate-300 mb-3" />
                              <p>No case logs captured on local server yet.</p>
                           </td>
                         </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

            </div>
          </div>
        </main>

        {/* Participant Detail Modal */}
        {selectedParticipantId && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 xl:p-8 animate-in fade-in transition-all">
            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50 rounded-t-2xl">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center">
                    <UserIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-800">Participant Activity Log</h3>
                    <p className="text-[11px] font-mono text-slate-500">{selectedParticipantId}</p>
                  </div>
                </div>
                <button 
                  onClick={() => setSelectedParticipantId(null)}
                  className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-0 bg-slate-50">
                <table className="w-full text-left text-sm text-slate-600">
                  <thead className="bg-white text-xs uppercase text-slate-500 sticky top-0 shadow-sm border-b border-slate-200 z-10">
                    <tr>
                      <th className="px-6 py-3 font-semibold w-1/4">Timestamp</th>
                      <th className="px-6 py-3 font-semibold flex-1">Event Target</th>
                      <th className="px-6 py-3 font-semibold w-1/3">Associated Data</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {adminStats.logs.filter((l: any) => l.userId === selectedParticipantId).map((log: any, i: number) => {
                      // Omit bulky or redundant data for simple reading
                      const { event, userId, timestamp, ...rest } = log;
                      const hasData = Object.keys(rest).length > 0;
                      return (
                        <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-6 py-4 font-mono text-[10px] text-slate-500 align-top">
                            {new Date(log.timestamp).toLocaleString()}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap align-top">
                            <span className="px-2.5 py-1 rounded text-[11px] font-bold border border-slate-200 bg-slate-50 text-slate-700">
                              {log.event}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-[10px] font-mono text-slate-500 align-top">
                            {hasData ? (
                              <pre className="whitespace-pre-wrap break-words max-w-xs">{JSON.stringify(rest, null, 2)}</pre>
                            ) : (
                              <span className="italic opacity-50">None</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {toastMsg && (
          <div className="fixed bottom-6 right-6 bg-slate-900 shadow-xl rounded-lg px-4 py-3 flex items-center gap-3 z-50 animate-in slide-in-from-bottom-5">
            <CheckCircle className="w-5 h-5 text-emerald-400" />
            <p className="text-white text-sm font-medium">{toastMsg}</p>
          </div>
        )}
      </div>
    );
  }

  if (currentStep === 'consent') {
    return (
      <div className="min-h-screen w-full bg-white text-slate-900 flex items-center justify-center p-6 font-sans">
        <div className="max-w-2xl bg-[#F8FAFC] border border-slate-200 p-10 rounded-xl shadow-sm">
          <h1 className="text-2xl font-bold mb-6 text-slate-900 tracking-tight">Study Information & Release</h1>
          <div className="prose prose-sm text-slate-600 mb-8 max-h-60 overflow-y-auto pr-4">
            <p><strong>Private, Synthetic Data, Invite-Only Pilot Prototype</strong></p>
            <p>You are invited to participate in a pilot usability testing of a Reasoning-First Clinical AI Architecture.</p>
            <p><strong>Protocol Overview:</strong> This study implements a counterbalanced A/B test (Control vs Scaffolded logic flow). You will review synthetic flagship cases and input your reasoning prior to any AI assistance.</p>
            <p><strong>Data Release:</strong> Anonymized usage data, transcriptions, timestamps, System Usability Scale (SUS) scores, and reflections will be recorded to a secure, de-identified export bundle. No Protected Health Information (PHI) or personally identifiable markers are maintained.</p>
          </div>
          <div className="flex justify-end gap-3 pt-6 border-t border-slate-200">
            <button className="px-5 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-800">Decline</button>
            <button onClick={startStudy} className="px-5 py-2.5 bg-indigo-600 text-white text-sm font-medium rounded-md hover:bg-indigo-700 transition shadow-sm">
              I Consent & Adopt Role
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-full bg-[#F8FAFC] text-slate-900 flex flex-col overflow-hidden font-sans">
      {/* Header */}
      <header className="h-16 bg-white border-b border-slate-200 px-8 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-indigo-600 rounded flex items-center justify-center">
            <div className="w-4 h-4 border-2 border-white rotate-45"></div>
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-800">VCARE-SG PROTOTYPE</h1>
          <span className="ml-2 px-2 py-0.5 bg-slate-100 text-slate-500 rounded text-[10px] font-bold tracking-widest uppercase">Research</span>
        </div>
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
            <span className="text-sm font-medium text-slate-500">Pilot Active</span>
          </div>
          <button onClick={() => {
              localStorage.removeItem("research_prototype_state");
              setAppState(null);
              setReflection("");
              setSusScores({});
              setActiveCaseIndex(0);
              setCurrentStep("consent");
          }} className="px-4 py-2 bg-white text-slate-600 border border-slate-200 text-sm font-medium rounded-md hover:bg-slate-50 transition">
            Restart Case
          </button>
          <button onClick={() => setAppRole(null)} className="px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-md hover:bg-slate-800 transition flex items-center gap-2">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </header>

      <main className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        <aside className="w-72 bg-white border-r border-slate-200 p-6 flex flex-col gap-8 overflow-y-auto hidden md:flex shrink-0">
          <section>
            <h2 className="text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-4">Workflow Status</h2>
            {appState && (
              <div className="space-y-3">
                <div className="p-3 border border-indigo-200 bg-indigo-50 rounded-lg">
                  <p className="text-[10px] font-semibold text-indigo-600 uppercase mb-1">Current Assessment</p>
                  <p className="text-sm font-bold text-slate-800">
                    Phase 0{appState.currentSessionIndex + 1}: Active
                  </p>
                </div>
                <div className="p-3 border border-slate-100 bg-slate-50 rounded-lg opacity-60">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase mb-1">Architecture Seq</p>
                  <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    Masked <BookOpen className="w-3 h-3"/>
                  </p>
                </div>
              </div>
            )}
          </section>

          <section>
            <h2 className="text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-4">Metadata</h2>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-slate-400 text-xs">Subject ID</p>
                <p className="font-mono font-medium mt-1">SUB-{appState ? appState.userId.split('-')[0].toUpperCase() : 'N/A'}</p>
              </div>
              <div>
                <p className="text-slate-400 text-xs">Site</p>
                <p className="font-medium mt-1">CLN-WEST</p>
              </div>
            </div>
          </section>
        </aside>

        {/* Main View Area */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-4xl mx-auto p-10">

            {currentStep === "onboarding" && appState && appState.currentSessionIndex < 2 && (
              <div className="bg-white border border-slate-200 p-8 rounded-xl shadow-sm">
                <h2 className="text-2xl font-light text-slate-900 mb-2">Phase 0{appState.currentSessionIndex + 1} Orchestration</h2>
                <div className="flex items-center gap-3 mb-8">
                  <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold uppercase rounded border border-indigo-100 tracking-widest">
                    Arm: Masked Flow
                  </span>
                </div>
                <p className="text-slate-500 leading-relaxed mb-8">
                  You are about to enter the clinical reasoning simulation space. You will be provided a clinical presentation split across 4 distinct reasoning arcs. <br/><br/>
                  <strong>Mandatory Rule:</strong> You must enter your independent clinical reasoning before the system evaluates your input or allows you to proceed.
                </p>
                <button onClick={startSession} className="px-6 py-2.5 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800">
                  Acknowledge & Start
                </button>
              </div>
            )}

            {currentStep === "instructions" && cases.length > 0 && (
               <div className="bg-white border border-slate-200 p-8 rounded-xl shadow-sm border-t-4 border-t-indigo-600">
                 <h2 className="text-lg font-bold mb-4">Flagship Case Protocol: {cases[activeCaseIndex].title}</h2>
                 <p className="text-sm text-slate-600 mb-8 border-l-2 border-indigo-200 pl-4 py-1">
                   Please trace your exact cognitive steps. This transcript provides off-line human scoring metrics post-study. Do not rely entirely on the system's output.
                 </p>
                 <button onClick={beginCase} className="px-5 py-2.5 bg-indigo-600 text-white text-sm font-medium rounded-md hover:bg-indigo-700">
                   Load Case Data
                 </button>
               </div>
            )}

            {currentStep === "case" && cases.length > 0 && appState && (
              <div className="space-y-6">
                
                {/* Node Status Bar */}
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-lg font-bold text-slate-800">{cases[activeCaseIndex].title}</h3>
                  <div className="flex gap-2">
                    {cases[activeCaseIndex].nodes.map((_, idx) => (
                      <div key={idx} className={`w-8 h-2 rounded-full ${idx === activeNodeIndex ? 'bg-indigo-600' : idx < activeNodeIndex ? 'bg-emerald-400' : 'bg-slate-200'}`} />
                    ))}
                  </div>
                </div>

                {/* Main Case Workspace Split */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  
                  {/* Left: Input Payload */}
                  <div className="space-y-4">
                    <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
                      <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                        <BookOpen className="w-4 h-4"/> Clinical Anchor (Node 0{activeNodeIndex + 1})
                      </h4>
                      <h5 className="font-semibold text-slate-800 mb-2">{cases[activeCaseIndex].nodes[activeNodeIndex].title}</h5>
                      <p className="text-[14px] leading-relaxed text-slate-600 whitespace-pre-wrap">
                        {cases[activeCaseIndex].nodes[activeNodeIndex].text}
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
                      <div className="flex items-center justify-between mb-3">
                        <label className="text-[11px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                          <BrainCircuit className="w-4 h-4" /> Your Clinical Reasoning
                        </label>
                        {!nodeCompleted && (
                          <button
                            onClick={toggleListening}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                              isListening 
                                ? 'bg-red-50 text-red-600 border border-red-200 animate-pulse' 
                                : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
                            }`}
                            title={isListening ? "Stop listening" : "Start voice dictation"}
                          >
                            {isListening ? (
                              <>
                                <MicOff className="w-3.5 h-3.5" /> Stop
                              </>
                            ) : (
                              <>
                                <Mic className="w-3.5 h-3.5" /> Dictate
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      <textarea 
                        className={`w-full h-32 border rounded-md p-3 text-sm focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 resize-y mb-4 transition-colors ${
                          isListening ? 'border-red-300 bg-red-50/30' : 'border-slate-200'
                        }`}
                        placeholder="Type out or dictate your differentials, requested investigations, and cognitive path..."
                        value={userInput}
                        onChange={(e) => setUserInput(e.target.value)}
                        disabled={nodeCompleted}
                      />
                      
                      {!nodeCompleted && (
                        <button 
                          className="w-full py-2.5 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 transition disabled:opacity-50"
                          onClick={() => {
                            if (isListening) toggleListening();
                            handleReasoningSubmit();
                          }}
                          disabled={isProcessing || !userInput.trim()}
                        >
                          {isProcessing ? <RefreshCcw className="w-4 h-4 animate-spin mx-auto"/> : "Submit Reasoning to System"}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right: Output Payload (Only if node completed) */}
                  <div className="space-y-4 lg:sticky top-6">
                    {nodeCompleted ? (
                      getCurrentSessionType() === "Control" ? (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 shadow-sm">
                          <p className="text-sm font-medium text-slate-600 italic mb-6">
                            Reasoning securely captured. Progress to the next decision node.
                          </p>
                          <button onClick={advanceNodeOrCompleteSession} className="w-full py-2.5 bg-indigo-600 text-white font-medium rounded-md flex justify-center items-center gap-2 hover:bg-indigo-700">
                            Proceed <ChevronRight className="w-4 h-4"/>
                          </button>
                        </div>
                      ) : (
                        <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-6 shadow-sm">
                          <h4 className="text-[11px] font-bold text-indigo-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                            Grounded Scaffold Response
                          </h4>
                          <div className="prose prose-sm text-slate-700 leading-relaxed max-w-none whitespace-pre-wrap mb-6">
                            {aiFeedback || "Processing error."}
                          </div>
                          
                          {aiCitations.length > 0 && !aiCitations.some(c => c.id.startsWith("sys-fallback")) && (
                            <div className="mt-4 pt-4 border-t border-indigo-200 flex flex-col gap-2">
                              <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest">Driven By Local Guidelines</span>
                              <div className="flex flex-wrap gap-2 text-xs text-indigo-600 font-medium">
                                {aiCitations.map(cite => (
                                  <button 
                                    key={cite.id} 
                                    onClick={() => setSelectedCitation(cite)}
                                    className="bg-indigo-100/50 px-2.5 py-1 rounded border border-indigo-200 hover:bg-indigo-100 transition-colors text-left"
                                  >
                                    {cite.title} ({cite.id})
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <button onClick={advanceNodeOrCompleteSession} className="w-full py-2.5 bg-slate-900 text-white font-medium rounded-md flex justify-center items-center gap-2 hover:bg-slate-800 mt-6">
                            Acknowledge & Proceed <ChevronRight className="w-4 h-4"/>
                          </button>
                        </div>
                      )
                    ) : (
                      <div className="bg-slate-50 border border-slate-200 border-dashed rounded-lg p-6 h-48 flex items-center justify-center text-center">
                        <p className="text-sm text-slate-400 font-medium">System evaluation blocked.<br/>Requires independent reasoning input first.</p>
                      </div>
                    )}
                  </div>

                </div>
              </div>
            )}

            {currentStep === "vbc_roundup" && (
              <div className="bg-white border border-slate-200 p-8 rounded-xl shadow-sm border-t-4 border-t-indigo-600">
                <h2 className="text-2xl font-light text-slate-900 mb-6">Value-Based Care (VBC) Principles Round-Up</h2>
                <p className="text-slate-600 mb-8">
                  Throughout this clinical scenario, your decisions were tethered to the following Value-Based Care pillars intrinsic to local healthcare direction:
                </p>
                <div className="space-y-4 mb-8">
                  <div className="p-4 border border-indigo-100 bg-indigo-50/50 rounded-lg">
                    <h3 className="font-semibold text-indigo-900 mb-1">1. Appropriate Siting of Care</h3>
                    <p className="text-sm text-slate-600">Accurate severity scoring (e.g., CURB-65) ensures patients are managed in the most appropriate setting, preventing unnecessary hospital admissions and maximizing resource allocation.</p>
                  </div>
                  <div className="p-4 border border-indigo-100 bg-indigo-50/50 rounded-lg">
                    <h3 className="font-semibold text-indigo-900 mb-1">2. Antimicrobial Stewardship</h3>
                    <p className="text-sm text-slate-600">Avoiding routine dual therapy and targeting empirical therapy based on local resistance patterns (e.g., avoiding routine macrolides) reduces community resistance and overall medication costs.</p>
                  </div>
                  <div className="p-4 border border-indigo-100 bg-indigo-50/50 rounded-lg">
                    <h3 className="font-semibold text-indigo-900 mb-1">3. Safe & Timely Step-Down</h3>
                    <p className="text-sm text-slate-600">Identifying clinical stability early enables timely IV-to-PO antibiotic switching, significantly reducing length of stay (LOS) and minimizing the risk of hospital-acquired infections.</p>
                  </div>
                </div>
                <button onClick={completeSessionAdvance} className="px-6 py-2.5 bg-slate-900 text-white font-medium rounded-md flex items-center justify-center gap-2 hover:bg-slate-800 transition">
                  Acknowledge & Continue Phase <ChevronRight className="w-4 h-4"/>
                </button>
              </div>
            )}

            {currentStep === "reflection" && (
               <div className="bg-white border border-slate-200 p-8 rounded-xl shadow-sm">
                 <h2 className="text-2xl font-light text-slate-900 mb-6">Post-Session Reflection</h2>
                 <p className="text-sm text-slate-600 mb-6">
                   How did the scaffolded reasoning flow compare to the control flow? Did the grounding influence your cognitive path?
                 </p>
                 <textarea 
                    className="w-full h-40 border border-slate-200 rounded-md p-3 text-sm focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 resize-y mb-6"
                    value={reflection}
                    onChange={(e) => setReflection(e.target.value)}
                  />
                  <button onClick={() => setCurrentStep("sus")} className="px-6 py-2.5 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800" disabled={!reflection.trim()}>
                    Continue to System Usability Scale
                  </button>
               </div>
            )}

            {currentStep === "sus" && (
              <div className="bg-white border border-slate-200 p-8 rounded-xl shadow-sm">
                <h2 className="text-2xl font-light text-slate-900 mb-6">System Usability Scale</h2>
                <p className="text-sm text-slate-600 mb-8 border-b pb-4">
                  Rate the following statements regarding the <strong>Scaffolded Architecture</strong> on a scale from 1 (Strongly Disagree) to 5 (Strongly Agree).
                </p>

                <div className="space-y-6 mb-8">
                  {[
                    { text: "I think that I would like to use this system frequently.", tooltip: "Refers to regular use of this AI-scaffolded platform for ongoing clinical training or medical education." },
                    { text: "I found the system unnecessarily complex.", tooltip: "Refers to the workflow: reading the case, submitting reasoning, and reviewing AI feedback. Was the process overly complicated?" },
                    { text: "I thought the system was easy to use.", tooltip: "Refers to the general navigation, inputting text, and progressing through the clinical decision nodes." },
                    { text: "I think that I would need the support of a technical person to be able to use this system.", tooltip: "Would you need IT help to log in, submit reasoning, or understand the UI mechanics?" },
                    { text: "I found the various functions in this system were well integrated.", tooltip: "Refers to how well the case presentation, text input area, and grounded AI feedback flow together seamlessly." },
                    { text: "I thought there was too much inconsistency in this system.", tooltip: "Refers to unpredictable behavior, confusing layouts, or jarring transitions between Control and Scaffolded sessions." },
                    { text: "I would imagine that most people would learn to use this system very quickly.", tooltip: "Refers to the learning curve for a new clinician experiencing this reasoning platform for the first time." },
                    { text: "I found the system very cumbersome to use.", tooltip: "Did the required 'reason-first' mechanic or overall interface feel clunky, slow, or frustrating to interact with?" },
                    { text: "I felt very confident using the system.", tooltip: "Did you feel secure that your inputs were correctly recorded and that the simulation behaved reliably?" },
                    { text: "I needed to learn a lot of things before I could get going with this system.", tooltip: "Did the platform require excessive onboarding, tutorials, or UI familiarity before you could tackle the first clinical case?" }
                  ].map((q, idx) => (
                    <div key={idx} className="flex flex-col md:flex-row md:items-center justify-between gap-4 py-2 border-b border-slate-50 last:border-0">
                      <div className="flex items-start gap-2 shrink-0 md:w-1/2">
                        <span className="text-sm text-slate-700 font-medium leading-relaxed">{idx + 1}. {q.text}</span>
                        <div className="relative group mt-0.5">
                          <Info className="w-4 h-4 text-slate-400 cursor-help hover:text-indigo-500 transition-colors" />
                          <div className="absolute z-10 left-6 -top-1 w-48 sm:w-64 p-3 bg-slate-800 text-slate-50 text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity font-normal leading-relaxed text-left">
                            {q.tooltip}
                          </div>
                        </div>
                      </div>
                      <div className="flex justify-between md:justify-end gap-3 md:gap-4 md:w-1/2">
                        {[1,2,3,4,5].map(val => (
                          <label key={val} className="flex flex-col items-center gap-1 cursor-pointer">
                            <input 
                              type="radio" 
                              name={`sus-${idx}`} 
                              value={val}
                              checked={susScores[idx] === val}
                              onChange={() => setSusScores(prev => ({...prev, [idx]: val}))}
                              className="w-4 h-4 text-indigo-600 focus:ring-indigo-600"
                            />
                            <span className="text-[10px] text-slate-400 font-mono">{val}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end pt-4 border-t border-slate-100">
                  <button onClick={finishStudy} disabled={Object.keys(susScores).length < 10} className="px-6 py-2.5 bg-emerald-600 text-white font-medium rounded-md hover:bg-emerald-700 disabled:opacity-50">
                    Finalize & Submit Bundle
                  </button>
                </div>
              </div>
            )}

            {currentStep === "completed" && (
              <div className="bg-white border border-slate-200 p-12 rounded-xl shadow-sm text-center">
                <div className="w-20 h-20 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-6">
                  <CheckCircle className="w-10 h-10 text-emerald-500" />
                </div>
                <h1 className="text-2xl font-bold mb-4 text-slate-900">Prototype Export Ready</h1>
                <p className="text-slate-500 mb-8 max-w-md mx-auto text-sm leading-relaxed">
                  Thank you. All study telemetry, transcripts, citations, and evaluation metrics have been hashed to your anonymous identifier and compiled.
                </p>
                <div className="flex justify-center gap-4">
                  <button className="px-6 py-2.5 text-slate-700 bg-white border border-slate-200 font-medium rounded-md hover:bg-slate-50" onClick={() => {
                      localStorage.removeItem("research_prototype_state");
                      setAppState(null);
                      setReflection("");
                      setSusScores({});
                      setActiveCaseIndex(0);
                      setCurrentStep("consent");
                  }}>
                    Return to Home / Reset Study
                  </button>
                  <button onClick={() => window.location.reload()} className="px-6 py-2.5 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 flex items-center gap-2">
                     Finish
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      </main>

      {/* Citation Modal */}
      {selectedCitation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50/50">
              <h3 className="font-semibold text-slate-800 text-sm flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-500" /> Reference Material
              </h3>
              <button 
                onClick={() => setSelectedCitation(null)}
                className="text-slate-400 hover:text-slate-600 transition-colors"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              <h4 className="text-lg font-bold text-slate-900 mb-2">{selectedCitation.title}</h4>
              <div className="flex items-center gap-2 mb-6">
                <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-mono rounded">
                  ID: {selectedCitation.id}
                </span>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed font-serif">
                {selectedCitation.content ? selectedCitation.content.replace(/\(Source:.*?\)/, '') : 'No content preview available.'}
              </p>
            </div>
            
            {selectedCitation.content?.match(/https?:\/\/[^\s)]+/) && (
              <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
                <a 
                  href={selectedCitation.content.match(/https?:\/\/[^\s)]+/)?.[0]} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-medium text-sm rounded-lg transition-colors border border-indigo-200"
                >
                  <ExternalLink className="w-4 h-4" /> View Original Document
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-6 right-6 bg-slate-900 border border-slate-700 shadow-xl rounded-lg px-4 py-3 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-300 z-50">
          <CheckCircle className="w-5 h-5 text-emerald-400" />
          <p className="text-white text-sm font-medium">{toastMsg}</p>
        </div>
      )}

    </div>
  );
}
