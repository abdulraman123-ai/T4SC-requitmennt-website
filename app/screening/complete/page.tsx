"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
export default function ScreeningComplete(){
  const [reference,setReference]=useState("");
  const [result,setResult]=useState<any>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    async function load(){
      const ref=localStorage.getItem("t4sc-application-reference")??"";
      const email=localStorage.getItem("t4sc-application-email")??"";
      setReference(ref);
      if(!ref||!email){setError("Sign in and open your applicant portal to view your result.");setLoading(false);return;}
      try{
        const response=await fetch("/api/applications/status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reference:ref,email}),cache:"no-store"});
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||"Your result is not available yet.");
        if(active)setResult(data);
      }catch(err){if(active)setError(err instanceof Error?err.message:"Your result could not be loaded.");}
      finally{if(active)setLoading(false);}
    }
    void load();
    return()=>{active=false;};
  },[]);
  const admissions=result?.admissions;
  const passed=admissions?.status==="admitted";
  const failed=admissions?.status==="not_selected";
  return <main className="page-shell"><section className="success-panel" data-reveal>
    <div className="success-icon">✓</div><span className="eyebrow">ASSESSMENT SUBMITTED</span>
    <h1>{loading?"Scoring your assessment…":passed?"You passed.":failed?"Assessment complete.":"Your work is saved."}<br/><span className="gradient-text">{loading?"Please wait.":passed?"Welcome to T4SC.":failed?"Thank you for applying.":"Your result is being prepared."}</span></h1>
    <p>{loading?"Your answers are being scored automatically. This normally takes a few minutes.":passed?"Your assessment score is ready. You can now access the T4SC Telegram community.":failed?"Your assessment has been scored and the required pass mark was not reached.":"Your submission is safely saved. Refresh this page shortly to see your score."}</p>
    <div className="reference-box"><span>APPLICATION REFERENCE</span><strong>{reference||"T4SC"}</strong></div>
    {admissions?.scoreSnapshot&&<div className="notice-panel"><b>Assessment result: {admissions.scoreSnapshot.overall}/100</b><p>Common reasoning: {admissions.scoreSnapshot.general}% · Department: {admissions.scoreSnapshot.department}% · Practical: {admissions.scoreSnapshot.practical}%</p><p className="small-note">Pass mark: 70/100 overall, with at least 50% in each stage.</p></div>}
    {error&&<p className="form-error" role="alert">{error}</p>}
    {passed&&<a href="/api/community-access" className="button">Join T4SC Community ↗</a>}
    {!passed&&<Link href="/portal" className="button">View applicant portal ↗</Link>}
  </section></main>;
}