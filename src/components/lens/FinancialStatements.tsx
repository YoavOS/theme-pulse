import { QuarterlyChart, QuarterlyTrends } from "./QuarterlyChart";
import { FinancialPreview, useFinancialPreview } from "./FinancialPreview";
import { flowStepNote } from "@/lib/lens/wholePicture";
import { flowAmount, flowSteps, IncomeFlowTrend, shareOfRevenue } from "./IncomeFlowTrend";
import { useState } from "react";
import { IncomeFlowWaterfall } from "./IncomeFlowWaterfall";
import type { LensPayload } from "@/lib/lens/types";
import { useLensLang } from "@/lib/lens/i18n";
import { AutoTerms } from "./Term";
import { RevenueSources } from "./RevenueSources";
import type { StatementPeriod } from "../../../supabase/functions/_shared/financialStatements";
const moneyFormatter=(currency:string)=>new Intl.NumberFormat("en-US",{style:"currency",currency,notation:"compact",maximumFractionDigits:1});
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const emptyStatement: StatementPeriod = {
 id: "", end: "", kind: "quarter", revenue: null, gross: null, cost: null, operating: null, net: null,
 tax: null, rnd: null, sga: null, ocf: null, capex: null, sbc: null, shares: null,
};
const colors=["hsl(var(--up))","hsl(var(--up))","hsl(var(--up))","hsl(var(--up))"];
export default function FinancialStatements({p,compact=false}:{p:LensPayload;compact?:boolean}) {
 const currency = p.reportingCurrency ?? "USD";
 const formatter = moneyFormatter(currency);
 const money = (value:number|null) => value === null ? "—" : formatter.format(value);
 const he=useLensLang()==="he", t=(en:string,h:string)=>he?h:en;
 const periods=p.statements??[];
 const [periodId,setPeriodId]=useState(periods[0]?.id??"");
 const [per100,setPer100]=useState(false),[selectedStep,setStep]=useState(0);
 const preview = useFinancialPreview<number>();
 const hasPeriod = periods.length > 0;
 const row=periods.find(x=>x.id===periodId)??periods[0]??emptyStatement;
 const restaurant = row.kind === "ttm" && !finite(row.restaurantCosts)
   ? periods.find(period => period.kind === "quarter" && finite(period.restaurantCosts)) ?? row : row;
 const restaurantSource = restaurant.fieldSources?.restaurantCosts?.url;
 // Banks have no cost of revenue, gross or operating profit. Their flow has the same four levels:
 // revenue → (non-interest expenses) → pre-provision profit → (credit-loss provisions) → profit before tax → (tax) → net profit.
 const bank=p.financial&&periods.some(x=>finite(x.nonIntExp));
 const bankFlow=(x:StatementPeriod):StatementPeriod=>{
   if(!bank) return x;
   const ppnr=finite(x.revenue)&&finite(x.nonIntExp)?x.revenue-x.nonIntExp:null;
   const pre=finite(x.pretax)?x.pretax:finite(ppnr)&&finite(x.provision)?ppnr-x.provision:null;
   return {...x,cost:null,gross:ppnr,operating:pre};
 };
 const fr=bankFlow(row), flowPeriods=bank?periods.map(bankFlow):periods;
 const vals=[fr.revenue,fr.gross,fr.operating,fr.net];
 const labels=bank?(he?["הכנסות","רווח לפני הפרשות","רווח לפני מס","רווח נקי"]:["Revenue","Pre-provision profit","Profit before tax","Net profit"])
   :he?["הכנסות","רווח גולמי","רווח תפעולי","רווח נקי"]:["Revenue","Gross profit","Operating profit","Net profit"];
 const step=bank && selectedStep>=7 ? 0 : selectedStep;
 const losses=flowSteps.slice(4,7).map(key=>flowAmount(fr,key));
 const lossLabels=bank?(he?["הוצאות שאינן ריבית","הפרשות להפסדי אשראי","מס ואחרות, נטו"]:["Non-interest expenses","Credit-loss provisions","Tax & other, net"])
   :he?["עלות ההכנסות","הוצאות תפעול","מס ואחרות, נטו"]:["Cost of revenue","Operating expenses","Tax & other, net"];
 const ratio=(v:number|null)=>shareOfRevenue(v,row.revenue);
 const fmt=(v:number|null)=>per100?(ratio(v)===null?"—":ratio(v)!.toFixed(1)):money(v);
 const canFlow=vals.every(finite)&&row.revenue!>0&&vals.every(x=>x!>=0)&&losses.every(finite);
 const revenueSplit=bank&&finite(row.nii)&&finite(row.nonii)?t(` Here: net interest income ${money(row.nii)} plus fees and other income ${money(row.nonii)}.`,` כאן: הכנסות ריבית נטו ${money(row.nii)} ועוד עמלות והכנסות אחרות ${money(row.nonii)}.`):"";
 const explanations=bank?[
 t("A bank's revenue is net interest income (what it earns on loans and securities minus what it pays depositors and lenders) plus fees and other income.","ההכנסות של בנק הן הכנסות ריבית נטו (מה שהוא מרוויח על הלוואות וניירות ערך פחות מה שהוא משלם למפקידים ולמלווים) ועוד עמלות והכנסות אחרות.")+revenueSplit,
 t("Revenue minus non-interest expenses (staff, technology, offices). It shows what the bank earns before setting money aside for bad loans.","ההכנסות פחות הוצאות שאינן ריבית (עובדים, טכנולוגיה, משרדים). זה מה שהבנק מרוויח לפני שהוא מפריש כסף להלוואות רעות."),
 t("Pre-provision profit minus the provision for credit losses. This is the bank's profit before income tax.","הרווח לפני הפרשות פחות ההפרשה להפסדי אשראי. זה הרווח של הבנק לפני מס הכנסה."),
 t("Profit after credit losses and tax. For a bank, compare it with shareholders' equity: that is return on equity.","הרווח אחרי הפסדי אשראי ומס. בבנק כדאי להשוות אותו להון העצמי: זו התשואה על ההון העצמי."),
 ]:[
 t("The starting point: revenue recognized in this reporting period. Revenue is not the same as cash collected.","נקודת ההתחלה: הכנסות שהוכרו בתקופת הדיווח. הכנסות אינן בהכרח כסף שכבר התקבל."),
 t("Revenue minus the direct cost of delivering products or services. This is what remains to fund research, selling and running the business.","הכנסות פחות העלות הישירה של המוצרים או השירותים. היתרה מממנת מחקר, שיווק וניהול."),
 t("Gross profit minus operating expenses. It describes the operating business before non-operating items and income tax.","הרווח הגולמי פחות ההוצאות התפעוליות. זהו הרווח מהפעילות לפני סעיפים שאינם תפעוליים ומס הכנסה."),
 t("Profit after all reported items. Tax and other items can increase or decrease the bridge; this is not operating cash flow.","הרווח לאחר כלל הסעיפים המדווחים. מס וסעיפים אחרים יכולים להגדיל או להקטין את היתרה; זה אינו תזרים המזומנים מהפעילות.")];
 const expenseLabels=[t("Research & development","מחקר ופיתוח"),t("Selling, general & administrative","מכירות, הנהלה וכלליות"),t("Other operating expenses","הוצאות תפעול אחרות")];
 const flowLabels=[...labels,...lossLabels,...expenseLabels];
 const expenseValues=flowSteps.slice(7).map(key=>flowAmount(row,key));
 const expenseParts = bank ? [] : expenseLabels.flatMap((label, i) => {
   const value = expenseValues[i], index = i + 7;
   const available = i < 2 ? finite(value) || flowPeriods.some(period => finite(flowAmount(period, flowSteps[index]))) : finite(value) && value > 0;
   return available ? [{ label, value, index }] : [];
 });
 const hasExpenseDetail = expenseParts.length > 0;
 const opex = losses[1];
 const useSankey = canFlow && (!hasExpenseDetail || (opex ?? 0) > 0);
 const isExpenseSplit = finite(opex) && opex > 0 && finite(expenseValues[2]);
 const flowScale = canFlow ? 140 / Math.max(...vals as number[]) : 0;
 const expenseNotes=[
   t("Reported R&D spending on developing products and technology. Its classification follows the company’s filing.","הוצאות מו״פ מדווחות לפיתוח מוצרים וטכנולוגיה. הסיווג נקבע לפי דוח החברה."),
   t("Selling, general and administrative expenses cover sales, marketing and running the business. When both are reported separately, their amounts are added.","הוצאות מכירה, הנהלה וכלליות מכסות מכירות, שיווק וניהול. כאשר שני הסעיפים מדווחים בנפרד, הסכומים מחוברים."),
   t("The remainder after subtracting reported R&D and SG&A from total operating expenses. It can include items such as restructuring and amortization.", "היתרה לאחר הפחתת מו״פ והוצאות מכירה והנהלה מהוצאות התפעול. השארית יכולה לכלול ארגון מחדש והפחתות."),
 ];
 // The same step said in this company's own words and dollars ("Making the chips … cost $54B, $29 of every $100").
 const specificKeys=["revenue","gross","operating","net","cost","opex","taxother"] as const;
 const specific=(i:number)=>i>=7 || (bank&&![0,3].includes(i))?null:flowStepNote(p,specificKeys[i],[...vals,...losses][i]??null,row.revenue??null,he);
 const flowValues=[...vals,...losses,...expenseValues];
 function selectMetric(index:number, anchor:HTMLButtonElement|SVGGElement, focus=false) {
   setStep(index);
   preview.pin(index,anchor,focus);
 }
 const stepAction=(index:number, name:string)=>{
   const trigger = preview.trigger<SVGGElement>(index);
   return {
     ...trigger, role:"button", tabIndex:0, "aria-label":name, "aria-pressed":step===index,
     onClick:(event:React.MouseEvent<SVGGElement>)=>selectMetric(index,event.currentTarget),
     onKeyDown:(event:React.KeyboardEvent<SVGGElement>)=>{
       trigger.onKeyDown(event);
       if(event.key==="Enter" || event.key===" "){event.preventDefault();selectMetric(index,event.currentTarget,true);}
     },
     className:"group cursor-pointer focus-visible:outline-none",
   };
 };
 const buttonAction = (index:number) => ({
   ...preview.trigger<HTMLButtonElement>(index), "aria-pressed":step===index,
   onClick:(event:React.MouseEvent<HTMLButtonElement>)=>selectMetric(index,event.currentTarget,event.detail===0),
 });
 const bridgeNotes=bank?[
   t("Non-interest expenses: salaries, technology, branches and other running costs. Banks compare them with revenue as the efficiency ratio; lower is leaner.","הוצאות שאינן ריבית: שכר, טכנולוגיה, סניפים ועלויות שוטפות אחרות. בנקים משווים אותן להכנסות ביחס היעילות; נמוך יותר פירושו רזה יותר."),
   t("Money set aside for loans that may not be repaid. It rises when the bank expects more defaults, so it swings with the economy.","כסף שמופרש להלוואות שאולי לא יוחזרו. ההפרשה עולה כשהבנק צופה יותר חדלות פירעון, ולכן היא משתנה עם מצב הכלכלה."),
   t("Profit before tax minus net profit: mostly income tax, plus small other items.","הרווח לפני מס פחות הרווח הנקי: בעיקר מס הכנסה, ועוד סעיפים קטנים."),
 ]:[
   t("Cost of revenue takes a share of every dollar of revenue. The smaller that share, the more is left as gross profit.","עלויות ישירות צורכות חלק מההכנסות. כשחלקן קטן, נשאר יותר כרווח גולמי."),
   t("This is the difference between gross and operating profit. Expenses can rise in dollars while using a smaller share of revenue.","זהו ההפרש בין רווח גולמי לרווח תפעולי. הוצאות יכולות לעלות בדולרים ולצרוך חלק קטן יותר מההכנסות."),
   t("This is operating profit minus net profit. A positive value reduces profit; a negative value adds to it. It includes tax and other items.","זהו הרווח התפעולי פחות הרווח הנקי. ערך חיובי מפחית את הרווח וערך שלילי מגדיל אותו. הוא כולל מס וסעיפים נוספים.")
 ];
 const previewStep = preview.active?.key;
 const previewShare = previewStep === undefined ? null : ratio(flowValues[previewStep]);
 const note = (index:number) => index < 4 ? explanations[index] : index < 7 ? bridgeNotes[index-4] : expenseNotes[index-7];
 const opexY = hasExpenseDetail && losses[2]! < 0 ? 302 + Math.abs(losses[2]!) * flowScale : 290;
 const opexWidth = Math.max(0, opex ?? 0) * flowScale;
 const firstExpenseLane = Math.max(opexY + opexWidth, 290 + Math.max(...losses.map(value => Math.abs(value ?? 0))) * flowScale) + 22;
 const forkHeight = (width: number) => expenseParts.length * 46 + width + 12;

 function expenseFork(x:number, y:number, firstLane:number, width:number) {
   const endX = 800;
   let sourceY = y;
   let laneY = firstLane;
   return <g role="group" aria-label={t("Operating expense breakdown","פילוח הוצאות תפעול")}>
     {expenseParts.map(({label,value,index}) => {
       const size = width > 0 && isExpenseSplit && finite(value) ? value / opex! * width : 0;
       const fromY = size > 0 ? sourceY : y + width / 2;
       const targetY = laneY;
       sourceY += size;
       laneY += 46 + size;
       const color = ["hsl(var(--down))", "hsl(29 76% 63%)", "hsl(274 42% 68%)"][index-7];
       const bend = x + (endX - x) * .40;
       const curve = (offset:number) => `C ${bend} ${fromY + offset}, ${bend} ${targetY + offset}, ${endX} ${targetY + offset}`;
       const ribbon = `M ${x} ${fromY} ${curve(0)} L ${endX} ${targetY+size} C ${bend} ${targetY+size}, ${bend} ${fromY+size}, ${x} ${fromY+size} Z`;
       const displayLabel = index === 8 ? t("Sales, general & admin","מכירות, הנהלה וכלליות") : label;
       return <g key={index} {...stepAction(index,label)}>
         {size > 0 ? <>
           <path d={ribbon} fill={color} opacity=".62" className="group-hover:opacity-90 group-focus-visible:opacity-90"/>
           <rect x={endX} y={targetY} width="9" height={Math.max(size, 2)} rx="2" fill={color}/>
         </> : <path d={`M ${x} ${fromY} ${curve(0)}`} stroke={color} strokeWidth="2" strokeDasharray="4 4" fill="none"
            className="opacity-60 group-hover:opacity-100 group-focus-visible:opacity-100"/>}
         <rect x={endX-8} y={targetY-13} width="218" height="47" rx="5" fill="currentColor" className="opacity-0 group-hover:opacity-10 group-focus-visible:opacity-10"/>
         <text x={endX+16} y={targetY+4} fill="currentColor" fontSize={15} fontWeight="500">{displayLabel}</text>
         <text x={endX+16} y={targetY+23} fill={color} fontSize={15}>{fmt(value)}</text>
       </g>;
     })}
   </g>;
 }
 return <section className="overflow-hidden rounded-2xl border border-border bg-card/40">
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 p-5">
   <div><p className="text-xs font-medium uppercase tracking-wider text-primary">{t("Follow the money","בעקבות הכסף")}</p><h2 className="mt-1 text-xl font-semibold">{t("How revenue becomes profit","איך הכנסות הופכות לרווח")}</h2><p className="mt-1 text-sm text-muted-foreground">{p.symbol} · {!hasPeriod?t("No statement data available","אין נתוני דוחות זמינים"):row.kind==="ttm"?<AutoTerms text={t("12 months ending","12 חודשים עד")}/>:t("Quarter ending","רבעון שהסתיים ב־")} {hasPeriod&&<><bdi>{row.end}</bdi> · {currency}</>}</p></div>
   {hasPeriod&&<div className="flex flex-wrap items-center gap-2"><label className="text-xs">{t("Period","תקופה")}<select aria-label={t("Statement period","תקופת הדוח")} value={row.id} onChange={e=>setPeriodId(e.target.value)} className="ms-2 rounded-lg border border-border bg-background px-2 py-2 text-sm">{periods.map(x=><option key={x.id} value={x.id}>{x.kind==="ttm"?"TTM":"Q"} · {x.end}</option>)}</select></label><button className="rounded-lg border border-border px-3 py-2 text-sm" aria-pressed={per100} onClick={()=>setPer100(!per100)}>{per100?t("Show amounts","הצגת סכומים"):t("Per 100 of revenue","לכל 100 הכנסות")}</button></div>}
  </header>
  <div className="p-4 sm:p-5">
   <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{labels.map((label,i)=><button key={label} type="button" {...buttonAction(i)} className={`rounded-xl border p-3 text-start transition-colors ${step===i?"border-primary/70 bg-primary/10":"border-border hover:bg-muted/40"}`}><span className="text-xs text-muted-foreground">{i+1}. <AutoTerms text={label}/></span><span className="mt-1 block font-mono text-xl font-semibold" dir="ltr" style={{color:(vals[i]??0)<0?"hsl(var(--down))":colors[i]}}>{fmt(vals[i])}</span><span className="text-xs text-muted-foreground">{ratio(vals[i])===null?(finite(vals[i])?"—":t("Not available","לא זמין")):<AutoTerms text={`${ratio(vals[i])!.toFixed(1)}% ${t("of revenue","מההכנסות")}`}/>}</span></button>)}</div>
   {hasPeriod&&<RevenueSources symbol={p.symbol} row={row} he={he} money={money} revenue={row.revenue??null}/>}
   {useSankey?<div className="mt-4 overflow-x-auto" tabIndex={0} aria-label={t("Income flow diagram; scroll horizontally on narrow screens","תרשים זרימת הרווח; ניתן לגלול אופקית במסך צר")}>
    <svg viewBox={`0 0 1020 ${hasExpenseDetail ? firstExpenseLane + forkHeight(opexWidth) : 450}`} className="mx-auto block max-h-[52vh] min-w-[540px] w-full" role="group" aria-label={t("Interactive income flow","תרשים זרימת רווח אינטראקטיבי")} direction="ltr">
     {vals.slice(0,3).map((v,i)=>{const x=35+i*260,nx=x+260,scale=140/Math.max(...vals as number[]),keep=Math.min(v!,vals[i+1]!)*scale,loss=Math.abs(losses[i]!)*scale;
      const sinkY=i===1 && losses[i]!>=0 ? opexY : 290;
      const band=(sy:number,ty:number,h:number)=>`M ${x+12} ${sy} C ${x+110} ${sy}, ${nx-110} ${ty}, ${nx} ${ty} L ${nx} ${ty+h} C ${nx-110} ${ty+h}, ${x+110} ${sy+h}, ${x+12} ${sy+h} Z`;
      return <g key={i}><path d={band(70,70,keep)} fill={colors[i+1]} opacity={0.3}/>{loss>0&&<g {...stepAction(i+4,lossLabels[i])}><path className="group-hover:opacity-70 group-focus-visible:opacity-70" d={losses[i]!>=0?band(70+keep,sinkY,loss):band(sinkY,70+keep,loss)} fill={losses[i]!>=0?"hsl(var(--down))":"hsl(var(--up))"} opacity={step===i+4?0.6:0.3}/><rect x={losses[i]!>=0?nx:x+12} y={sinkY} width={12} height={Math.max(loss,1)} rx={2} fill={losses[i]!>=0?"hsl(var(--down))":"hsl(var(--up))"}/><text x={losses[i]!>=0?nx-10:x+22} y={sinkY-20} textAnchor={losses[i]!>=0?"end":"start"} fill="currentColor" fontSize={12}><AutoTerms svg text={losses[i]!>=0?lossLabels[i]:t("Other income / tax, net","הכנסה אחרת / מס, נטו")}/></text><text x={losses[i]!>=0?nx-10:x+22} y={sinkY-4} textAnchor={losses[i]!>=0?"end":"start"} fill={losses[i]!>=0?"hsl(var(--down))":"hsl(var(--up))"} fontSize={13}>{fmt(Math.abs(losses[i]!))}</text></g>}</g>;})}
     {vals.map((v,i)=><g key={i} {...stepAction(i,labels[i])}><rect x={30+i*260} y={15} width={165} height={196} rx={6} fill="currentColor" className={step===i?"opacity-10":"opacity-0 group-hover:opacity-10 group-focus-visible:opacity-15"}/><rect x={35+i*260} y={70} width={12} height={Math.max(1,v!*140/Math.max(...vals as number[]))} rx={3} fill={colors[i]}/><text x={35+i*260} y={30} fill="currentColor" fontSize={13}><AutoTerms svg text={labels[i]}/></text><text x={35+i*260} y={50} fill={colors[i]} fontSize={16}>{fmt(v)}</text></g>)}
     {hasExpenseDetail && expenseFork(567, opexY, firstExpenseLane, opexWidth)}
    </svg>
   </div>:<IncomeFlowWaterfall values={flowValues.slice(0,7)} labels={flowLabels.slice(0,7)} format={fmt} selected={step} action={stepAction}
      title={t("Income flow with profit and loss around zero","זרימת הכנסות עם רווח והפסד סביב האפס")} zeroLabel="0"
      expenseHeight={hasExpenseDetail ? forkHeight(58) : undefined}
      renderExpenseFork={hasExpenseDetail ? (x,y,width) => expenseFork(x,y,336,width) : undefined} />}
   <p className="mt-2 text-xs text-muted-foreground">{<AutoTerms text={useSankey
      ? t("Blue shows revenue, profit and net additions. Pink shows expenses. Hover or focus for quarterly history. Select a step for its share of revenue.","כחול מציין הכנסות, רווח ותוספות. ורוד מציין הוצאות. העבירו עכבר או התמקדו להיסטוריה רבעונית. בחרו שלב לחלק מההכנסות.")
      : t("The zero line separates profit from loss. Hover or focus for quarterly history. Select a step for its share of revenue. A dash means the figure is unavailable.","קו האפס מפריד בין רווח להפסד. העבירו עכבר או התמקדו להיסטוריה רבעונית. בחרו שלב לחלק מההכנסות. מקף מציין נתון חסר.")}/>}</p>
   {previewStep !== undefined && <FinancialPreview preview={preview} label={flowLabels[previewStep] + " " + t("quarterly history","היסטוריה רבעונית")}
     closeLabel={t("Close quarterly history","סגירת היסטוריה רבעונית")} className="w-[min(495px,calc(100vw-24px))]"
     heading={<>
       <div className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
         <span>{p.symbol} · {flowLabels[previewStep]}</span><bdi>{money(flowValues[previewStep])}</bdi>
       </div>
       <p className="mt-1 text-xs text-muted-foreground">{row.kind==="ttm" ? t("12 months ending","12 חודשים עד") : t("Quarter ended","רבעון שהסתיים ב־")} <bdi>{row.end}</bdi>
         {previewShare !== null && <> · <bdi>{previewShare.toFixed(1)}%</bdi> {t("of revenue","מההכנסות")}</>}
       </p>
       <p className="mt-1 text-xs leading-relaxed text-muted-foreground"><AutoTerms text={specific(previewStep) ?? note(previewStep)}/></p>
     </>}>
     {flowPeriods.some(period=>period.kind==="quarter" && finite(flowAmount(period,flowSteps[previewStep])))
       ? <QuarterlyChart key={row.id + ":" + previewStep} periods={flowPeriods} currency={currency}
           field={previewStep < 4 ? flowSteps[previewStep] as "revenue"|"gross"|"operating"|"net" : undefined}
           label={t("Quarterly history","היסטוריה רבעונית")} showEstimates={false}
           initialPeriodId={row.kind==="quarter" ? row.id : undefined} compact
           valueFor={period=>flowAmount(period,flowSteps[previewStep])}/>
       : <p className="py-3 text-xs text-muted-foreground">{t("No comparable filed quarters for this metric.","אין רבעונים מדווחים להשוואה עבור מדד זה.")}</p>}
   </FinancialPreview>}
   <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("Expense trends","מגמות הוצאות")}>
    {lossLabels.map((label,i)=><button key={label} type="button" {...buttonAction(i+4)}
      className={`rounded-lg border px-3 py-1.5 text-xs ${step===i+4?"border-primary/60 bg-primary/10 text-foreground":"border-border text-muted-foreground hover:bg-muted/40"}`}>
      {label}
    </button>)}
   </div>
   {hasExpenseDetail && !isExpenseSplit && <p className="mt-1 text-xs text-muted-foreground">
     {t("Dashed branches show reported expense lines whose full split could not be verified for this period.", "קווים מקווקוים מציגים סעיפי הוצאות מדווחים שאין פילוח מאומת מלא עבורם בתקופה זו.")}
   </p>}
   <div className={`mt-3 grid items-start gap-3 ${compact ? "2xl:grid-cols-2" : "xl:grid-cols-2"}`}>
   <div className="rounded-xl border border-primary/20 bg-primary/5 p-4" aria-live="polite">
    <h3 className="font-semibold"><AutoTerms text={flowLabels[step]}/> · <bdi>{fmt(flowValues[step])}</bdi></h3>
    {specific(step)&&<p className="mt-1 text-sm font-medium leading-relaxed"><AutoTerms text={specific(step)!}/></p>}<p className="mt-1 text-sm leading-relaxed text-muted-foreground"><AutoTerms text={step<4?explanations[step]:step<7?bridgeNotes[step-4]:expenseNotes[step-7]}/></p>
   </div>
   {finite(restaurant.restaurantCosts) && finite(restaurant.revenue) && restaurant.revenue > 0 && (
     <aside className="rounded-xl border border-border bg-muted/20 px-4 py-3">
       <div className="flex flex-wrap items-baseline gap-3">
         <h3 className="text-sm font-semibold">{t("Restaurant-level operating margin","שיעור רווח תפעולי במסעדות")}</h3>
         <bdi className="font-mono text-lg text-primary">{((restaurant.revenue-restaurant.restaurantCosts)/restaurant.revenue*100).toFixed(1)}%</bdi>
         <bdi className="text-xs text-muted-foreground">{restaurant.end}</bdi>
         {restaurantSource && <a href={restaurantSource} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">{t("SEC filing","דוח SEC")}</a>}
       </div>
       <p className="mt-1 text-xs text-muted-foreground">{t("Sales left after food, labor, occupancy and other restaurant costs, before depreciation and corporate costs.","ההכנסות שנותרו אחרי מזון, שכר, תפוסה ועלויות מסעדה אחרות, לפני פחת ועלויות מטה.")}</p>
     </aside>
   )}
   {hasPeriod&&<IncomeFlowTrend currency={currency} periods={flowPeriods} period={fr} step={flowSteps[step]} label={flowLabels[step]} onSelect={setPeriodId} />}
   </div>
   {Object.values(row.fieldSources ?? {}).filter((source,index,sources)=>sources.findIndex(item=>item.url===source.url)===index).map(source=>
     <a key={source.url} href={source.url} target="_blank" rel="noreferrer" className="mt-2 block text-xs text-primary underline">
       {t("Supplemental filing via", "דוח משלים דרך")} {source.provider}
     </a>)}
   {row.sourceUrl && <a href={row.sourceUrl} target="_blank" rel="noreferrer" className="mt-3 block text-xs text-primary underline">{t("Open the SEC release for this quarter","פתיחת פרסום ה־SEC לרבעון זה")}</a>}
   {hasPeriod&&!row.sourceUrl&&<p className="mt-3 text-xs leading-relaxed text-muted-foreground">{<AutoTerms text={p.sec.sourceUrl ? t("Source: SEC Form 6-K quarterly releases. A 12-month view sums four consecutive quarters. Figures without verified inputs are blank.","מקור: פרסומים רבעוניים בטופס 6-K של ה־SEC. תצוגת 12 חודשים מסכמת ארבעה רבעונים רצופים. נתונים שלא אומתו נשארים ריקים.") : t("SEC structured filing data. Gross and operating expense bridges are calculated by subtraction. Tax & other is the net difference between operating and net profit; it is not tax alone. Segment revenue is unavailable in these figures.","מקור: דיווחים מובנים של ה־SEC. ההפרשים מחושבים בחיסור. מס ואחרות הם ההפרש הכולל בין הרווח התפעולי לנקי, ולא מס בלבד. פילוח הכנסות לפי מגזרים אינו זמין במקור זה ולא הושלם בהערכה.")}/>}</p>}
   {!compact&&hasPeriod&&<><details className="mt-4 rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-medium">{t("Statement details and reconciliation","פירוט הדוח והתאמת הסכומים")}</summary><table className="mt-3 w-full text-sm"><caption className="text-start text-xs text-muted-foreground">{t("Reported or derived from reported totals; — means unavailable.","נתונים מדווחים או מחושבים מסכומים מדווחים; — מציין מידע חסר.")}</caption><tbody>{(bank?[[t("Net interest income","הכנסות ריבית נטו"),row.nii],[t("Fees and other non-interest income","עמלות והכנסות אחרות שאינן ריבית"),row.nonii],[t("Revenue (net of interest expense)","הכנסות, נטו מהוצאות ריבית"),row.revenue],[t("Non-interest expenses","הוצאות שאינן ריבית"),row.nonIntExp??null],[t("Pre-provision profit","רווח לפני הפרשות"),fr.gross],[t("Credit-loss provisions","הפרשות להפסדי אשראי"),row.provision??null],[t("Profit before tax","רווח לפני מס"),fr.operating],[t("Income tax expense / benefit","הוצאת מס / הטבת מס"),row.tax],[t("Net profit","רווח נקי"),row.net]]:[[t("Revenue","הכנסות"),row.revenue],[t("Cost of revenue","עלות ההכנסות"),row.cost],[t("Gross profit","רווח גולמי"),row.gross],[t("Operating expenses (derived)","הוצאות תפעול, מחושב"),losses[1]],[t("Reported R&D","מו״פ מדווח"),row.rnd],[t("Reported selling, general & administrative","מכירות, הנהלה וכלליות, מדווח"),row.sga],[t("Operating profit","רווח תפעולי"),row.operating],[t("Income tax expense / benefit","הוצאת מס / הטבת מס"),row.tax],[t("Other contribution (net − operating + tax)","תרומה אחרת (נקי פחות תפעולי ועוד מס)"),finite(row.net)&&finite(row.operating)&&finite(row.tax)?row.net-row.operating+row.tax:null],[t("Net profit","רווח נקי"),row.net]]).map(([label,v])=><tr key={String(label)} className="border-b border-border/40"><th scope="row" className="py-2 text-start font-normal"><AutoTerms text={String(label)}/></th><td className="text-end font-mono" dir="ltr">{fmt(v as number|null)}</td></tr>)}</tbody></table></details>
   {!p.financial && <div id="st-cash" className="scroll-mt-4"><CashBridge row={row} he={he} money={money}/></div>}
   <div id="st-trends" className="mt-6 scroll-mt-4"><h3 className="text-base font-semibold">{t("The direction matters","גם המגמה חשובה")}</h3><p className="mb-3 text-xs text-muted-foreground">{<AutoTerms text={t("Quarterly values, oldest to newest. Gaps are missing data; quarter labels are fiscal period ends.","נתונים רבעוניים מהישן לחדש. פערים מציינים מידע חסר; התאריכים הם סופי תקופות הדיווח.")}/>}</p><QuarterlyTrends currency={currency} symbol={p.symbol} periods={periods} financial={p.financial}/></div></>}
  </div>
 </section>;
}
function CashBridge({row,he,money}:{row:StatementPeriod;he:boolean;money:(v:number|null)=>string}) {const fcf=finite(row.ocf)&&finite(row.capex)?row.ocf-row.capex:null;const after=finite(fcf)&&finite(row.sbc)?fcf-row.sbc:null;return <div className="mt-5 rounded-xl border border-border p-4"><h3 className="font-semibold">{he?"הרווח אינו המזומן":"Profit is not cash"}</h3><div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">{[[he?"תזרים מפעילות":"Operating cash",row.ocf],[he?"השקעה בציוד ונכסים":"Capital spending",row.capex],[he?"תזרים חופשי":"Free cash flow",fcf],[he?"לאחר עלות תגמול במניות":"After stock compensation",after]].map(([k,v])=><div key={String(k)}><p className="text-xs text-muted-foreground"><AutoTerms text={String(k)}/></p><p className="mt-1 font-mono text-lg" dir="ltr">{money(v as number|null)}</p></div>)}</div><p className="mt-3 text-xs text-muted-foreground">{<AutoTerms text={he?"תזרים חופשי = תזרים מפעילות פחות השקעות הוניות. הפחתת תגמול במניות היא התאמה כלכלית, לא תשלום מזומן נוסף.":"Free cash flow = operating cash flow − capital spending. Subtracting stock compensation is an economic adjustment, not another cash payment."}/>}</p></div>}
