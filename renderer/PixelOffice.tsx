import React from "react";
import type { Agent, AgentSession, Run } from "../shared/types";

const positions = [
  { left: 19, top: 40 }, { left: 50, top: 40 }, { left: 81, top: 40 },
  { left: 19, top: 70 }, { left: 50, top: 70 }, { left: 81, top: 70 },
];
const skins = ["#efbd8e", "#b97d5c", "#f4d0a8", "#875943", "#d99f78", "#e7b092"];
const hairs = ["#483533", "#292e3a", "#a75f3f", "#40302d", "#6b4835", "#30343a"];

function Person({ agent, index, working }: { agent: Agent; index: number; working: boolean }) {
  const skin = skins[index % skins.length];
  const hair = hairs[index % hairs.length];
  return <svg className="pixel-person" viewBox="0 0 32 48" aria-hidden="true" shapeRendering="crispEdges">
    <ellipse cx="16" cy="46" rx="11" ry="2" fill="#4e413a" opacity=".3" />
    <g className="person-legs">
      <path fill="#354354" d="M9 32h6v9H9zM17 32h6v9h-6z" />
      <path fill="#29323c" d="M8 40h7v4H7v-2h1zM17 40h7v2h1v2h-8z" />
    </g>
    <path fill={agent.color || "#70a6a0"} d="M9 21h14v3h3v10H6V24h3z" />
    <path fill="#ffffff" opacity=".23" d="M10 22h4v10h-4z" />
    <g className={working ? "person-arms typing" : "person-arms"}>
      <path fill={agent.color || "#70a6a0"} d="M5 24h5v9H5zM22 24h5v9h-5z" />
      <path fill={skin} d="M5 32h5v4H5zM22 32h5v4h-5z" />
    </g>
    <path fill={skin} d="M10 8h12v3h2v8h-2v3H10v-3H8v-8h2z" />
    <path fill={hair} d="M9 7h2V5h10v2h3v7h-3v-3h-3V9h-2v2h-5v3H8V9h1z" />
    <path fill="#42383a" d="M11 15h2v2h-2zM19 15h2v2h-2z" />
    <path fill="#a85f59" d="M14 19h4v1h-4z" />
    <path fill="#f9d9bd" opacity=".6" d="M9 17h2v2H9zM21 17h2v2h-2z" />
  </svg>;
}

export function PixelOffice({ agents, runs, sessions, onAgent }: {
  agents: Agent[]; runs: Run[]; sessions: AgentSession[]; onAgent: (agent: Agent) => void;
}) {
  const working = (a: Agent) => a.status === "running" || runs.some(r => r.agentId === a.id && r.status === "running") || sessions.some(s => s.agentId === a.id && s.status === "running");
  const active = agents.filter(working).length;
  return <div className="pixel-office" aria-label={`Ofis: ${active} ajan çalışıyor`}>
    <svg className="office-art" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true" shapeRendering="crispEdges">
      <defs>
        <pattern id="floorboards" width="40" height="22" patternUnits="userSpaceOnUse"><rect width="40" height="22" fill="#ba8f70"/><path d="M0 21h40M20 0v10M0 10h40M0 10v11M40 10v11" stroke="#a77b60" strokeWidth="1"/><path d="M4 5h12M25 15h10" stroke="#d0a384" opacity=".55"/></pattern>
        <pattern id="rugPattern" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#86a89a"/><path d="M0 6h12M6 0v12" stroke="#a7c1ae" strokeWidth="1"/></pattern>
      </defs>
      <rect width="400" height="260" fill="#d8ccb2"/><rect y="63" width="400" height="197" fill="url(#floorboards)"/>
      <rect y="57" width="400" height="7" fill="#75665c"/><rect y="56" width="400" height="2" fill="#f4e1bd"/>
      <rect x="15" y="11" width="66" height="35" fill="#8e6e58"/><rect x="19" y="15" width="58" height="27" fill="#aed4cb"/><path d="M19 31h58v11H19z" fill="#8db7a3"/><path d="M46 15h4v27h-4zM19 26h58v3H19z" fill="#eee5cc"/><path d="M25 20h10M56 19h12" stroke="#e4f1de" strokeWidth="3"/>
      <rect x="111" y="15" width="65" height="25" fill="#6d5b50"/><rect x="114" y="18" width="59" height="19" fill="#eadfbf"/><text x="143" y="31" textAnchor="middle" fontSize="8" fontWeight="bold" fill="#6b7160" fontFamily="sans-serif" letterSpacing="1">ORBIT DESK</text>
      <rect x="207" y="10" width="55" height="39" fill="#8c6e5b"/><rect x="211" y="14" width="47" height="31" fill="#cde0d0"/><path d="M211 32h47v13h-47z" fill="#92b59d"/><path d="M233 14h3v31h-3zM211 26h47v3h-47z" fill="#f5e8ce"/>
      <rect x="297" y="7" width="37" height="49" fill="#765d50"/><rect x="301" y="11" width="29" height="45" fill="#aa8265"/><rect x="322" y="32" width="3" height="3" fill="#f1d78e"/>
      <rect x="347" y="15" width="38" height="37" fill="#8a6a56"/><rect x="350" y="18" width="32" height="31" fill="#d8b78c"/><path d="M351 32h30M358 20v10M365 20v10M372 20v10" stroke="#92765e" strokeWidth="2"/><path d="M354 23h4v7h-4zM363 20h3v10h-3zM373 22h4v8h-4z" fill="#86a99c"/>
      <rect x="113" y="185" width="174" height="61" fill="#739589"/><rect x="118" y="190" width="164" height="51" fill="url(#rugPattern)"/><path d="M122 194h156v43H122z" fill="none" stroke="#c0d0b7" strokeWidth="2"/>
      <g fill="#729a75"><path d="M18 78h9v18H18zM12 72h10v10H12zM24 68h9v14h-9zM16 64h9v13h-9z"/><path d="M367 201h9v18h-9zM359 196h12v10h-12zM374 191h10v14h-10zM367 187h9v15h-9z"/></g><g fill="#b66f56"><path d="M15 91h16v11H15zM362 215h17v11h-17z"/></g>
      <g>{[0,1].flatMap(row => [0,1,2].map(col => { const x=42+col*124, y=89+row*77; return <g key={`${row}-${col}`} transform={`translate(${x} ${y})`}>
        <rect x="3" y="26" width="76" height="8" fill="#785747"/><rect x="8" y="32" width="5" height="14" fill="#765342"/><rect x="69" y="32" width="5" height="14" fill="#765342"/><rect y="12" width="82" height="17" fill="#d4ac7d"/><rect x="3" y="15" width="76" height="10" fill="#e4c398"/>
        <rect x="24" y="-1" width="34" height="21" fill="#49575a"/><rect x="27" y="2" width="28" height="15" fill="#83b2a9"/><path d="M30 6h15M30 9h20M30 12h12" stroke="#c8e1ca" strokeWidth="1"/><rect x="39" y="19" width="4" height="4" fill="#49575a"/><rect x="31" y="23" width="20" height="2" fill="#667477"/><rect x="65" y="17" width="6" height="6" fill="#f4e9d5"/><rect x="66" y="18" width="4" height="2" fill="#8d614c"/>
      </g>}))}</g>
      <rect x="18" y="228" width="57" height="18" fill="#6b8278"/><rect x="21" y="222" width="51" height="14" fill="#91ae9e"/><rect x="24" y="225" width="20" height="8" fill="#b0c7b2"/><rect x="47" y="225" width="20" height="8" fill="#b0c7b2"/>
      <rect x="316" y="232" width="31" height="13" fill="#936d54"/><rect x="313" y="228" width="37" height="7" fill="#d4b38d"/><rect x="323" y="224" width="8" height="4" fill="#f3dfbb"/>
    </svg>
    {agents.slice(0, positions.length).map((agent, index) => {
      const isWorking = working(agent);
      const pos = positions[index];
      return <button key={agent.id} className={`office-person ${isWorking ? "is-working" : agent.status === "idle" ? "is-idle" : "is-away"}`} style={{ left: `${pos.left}%`, top: `${pos.top}%`, "--delay": `${index * -.7}s` } as React.CSSProperties} onClick={() => onAgent(agent)} aria-label={`${agent.name}: ${isWorking ? "çalışıyor" : agent.status === "idle" ? "hazır" : agent.status === "error" ? "hata" : "çevrimdışı"}. Ajanı düzenle`} title={`${agent.name} — ${isWorking ? "Çalışıyor" : agent.status === "idle" ? "Hazır" : agent.status === "error" ? "Hata" : "Çevrimdışı"}`}>
        <span className="person-sprite"><Person agent={agent} index={index} working={isWorking}/></span>
        <span className="person-name"><i />{agent.name}</span>
      </button>;
    })}
    {agents.length === 0 && <div className="office-empty">Ekibiniz burada görünecek</div>}
    <div className="pixel-office-caption"><span><i /> {active} çalışıyor</span><span>{agents.length > 6 ? `+${agents.length - 6} ekipte` : `${agents.length} ekip üyesi`}</span></div>
  </div>;
}
