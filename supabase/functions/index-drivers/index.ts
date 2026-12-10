// Computes weighted contribution of top constituents to QQQ / SPY index move.
// GET /?index=QQQ|SPY&timeframe=today|1w|1m|3m
// Static contribution weights are approximate. Breadth uses the current S&P membership when available.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isTradingDay, marketCloseMinutes, nyNow, prevTradingDay } from "../_shared/usMarketDates.ts";

import { loadStagePerformance } from "./stagePerformance.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0";

// Full constituent weights (% of index). QQQ ≈ 100 holdings, SPY ≈ 500 holdings.
// QQQ holdings (Invesco Nasdaq-100)
const QQQ_WEIGHTS: Array<[string, string, number]> = [
  ["NVDA", "NVIDIA Corp", 9.1],
  ["MSFT", "Microsoft Corp", 8.4],
  ["AAPL", "Apple Inc", 7.8],
  ["AMZN", "Amazon.com Inc", 5.7],
  ["AVGO", "Broadcom Inc", 5.2],
  ["META", "Meta Platforms", 4.8],
  ["TSLA", "Tesla Inc", 3.4],
  ["GOOGL", "Alphabet Inc Class A", 2.7],
  ["GOOG", "Alphabet Inc Class C", 2.6],
  ["COST", "Costco Wholesale", 2.6],
  ["WMT", "Walmart Inc.", 2.4815],
  ["NFLX", "Netflix Inc", 2.3],
  ["TMUS", "T-Mobile US", 1.6],
  ["CSCO", "Cisco Systems", 1.6],
  ["PLTR", "Palantir Technologies", 1.4],
  ["LIN", "Linde plc", 1.4],
  ["AZN", "AstraZeneca plc", 1.3],
  ["AMD", "Advanced Micro Devices", 1.3],
  ["INTU", "Intuit Inc", 1.3],
  ["INTC", "Intel Corporation", 1.2945],
  ["PEP", "PepsiCo Inc", 1.2],
  ["ISRG", "Intuitive Surgical", 1.2],
  ["QCOM", "Qualcomm Inc", 1.1],
  ["ADBE", "Adobe Inc", 1.1],
  ["BKNG", "Booking Holdings", 1.1],
  ["TXN", "Texas Instruments", 1.0],
  ["AMGN", "Amgen Inc", 1.0],
  ["AMAT", "Applied Materials", 0.9],
  ["PANW", "Palo Alto Networks", 0.9],
  ["MU", "Micron Technology", 0.9],
  ["HON", "Honeywell International", 0.8],
  ["CMCSA", "Comcast Corp", 0.8],
  ["VRTX", "Vertex Pharmaceuticals", 0.8],
  ["LRCX", "Lam Research", 0.7],
  ["GILD", "Gilead Sciences", 0.7],
  ["ADI", "Analog Devices", 0.7],
  ["KLAC", "KLA Corp", 0.7],
  ["MELI", "MercadoLibre Inc", 0.7],
  ["ADP", "Automatic Data Processing", 0.7],
  ["CRWD", "CrowdStrike Holdings", 0.7],
  ["MDLZ", "Mondelez International", 0.6],
  ["SBUX", "Starbucks Corp", 0.6],
  ["CTAS", "Cintas Corp", 0.6],
  ["ASML", "ASML Holding", 0.6],
  ["ARM", "Arm Holdings plc American Depositary Shares", 0.5246],
  ["SNPS", "Synopsys Inc", 0.5],
  ["CDNS", "Cadence Design Systems", 0.5],
  ["MRVL", "Marvell Technology", 0.5],
  ["ORLY", "O'Reilly Automotive", 0.5],
  ["FTNT", "Fortinet Inc", 0.5],
  ["ABNB", "Airbnb Inc", 0.5],
  ["SNDK", "Sandisk Corporation", 0.4936],
  ["STX", "Seagate Technology Holdings PLC Ordinary Shares (Ireland)", 0.4224],
  ["REGN", "Regeneron Pharmaceuticals", 0.4],
  ["WDAY", "Workday Inc", 0.4],
  ["APP", "Applovin Corporation", 0.3985],
  ["WDC", "Western Digital Corporation", 0.3934],
  ["PDD", "PDD Holdings Inc. American Depositary Shares", 0.323],
  ["SHOP", "Shopify Inc. Subordinate Voting Shares", 0.3077],
  ["CEG", "Constellation Energy Corporation", 0.2285],
  ["MAR", "Marriott International", 0.2205],
  ["MNST", "Monster Beverage Corporation", 0.2017],
  ["CSX", "CSX Corporation", 0.2009],
  ["MPWR", "Monolithic Power Systems, Inc.", 0.1803],
  ["DDOG", "Datadog, Inc.", 0.1753],
  ["NXPI", "NXP Semiconductors N.V.", 0.1743],
  ["DASH", "DoorDash, Inc.", 0.1643],
  ["ROST", "Ross Stores, Inc.", 0.1623],
  ["AEP", "American Electric Power Company, Inc.", 0.1612],
  ["WBD", "Warner Bros. Discovery, Inc. Series A", 0.1602],
  ["BKR", "Baker Hughes Company", 0.1506],
  ["MSTR", "Strategy Inc", 0.1472],
  ["PCAR", "PACCAR Inc.", 0.1375],
  ["FANG", "Diamondback Energy, Inc.", 0.1356],
  ["MCHP", "Microchip Technology Incorporated", 0.1203],
  ["EA", "Electronic Arts Inc.", 0.1191],
  ["ADSK", "Autodesk, Inc.", 0.1183],
  ["FAST", "Fastenal Company", 0.1176],
  ["XEL", "Xcel Energy Inc.", 0.1152],
  ["FER", "Ferrovial N.V. Ordinary Shares", 0.114],
  ["TTWO", "Take-Two Interactive Software, Inc.", 0.1063],
  ["EXC", "Exelon Corporation", 0.1051],
  ["ODFL", "Old Dominion Freight Line, Inc.", 0.1],
  ["IDXX", "IDEXX Laboratories, Inc.", 0.0988],
  ["CCEP", "Coca-Cola Europacific Partners plc Ordinary Shares", 0.0961],
  ["KDP", "Keurig Dr Pepper Inc.", 0.0932],
  ["PYPL", "PayPal Holdings, Inc.", 0.0928],
  ["ALNY", "Alnylam Pharmaceuticals, Inc.", 0.0907],
  ["TRI", "Thomson Reuters Corporation Common Shares", 0.0855],
  ["PAYX", "Paychex, Inc.", 0.0777],
  ["ROP", "Roper Technologies, Inc.", 0.0767],
  ["AXON", "Axon Enterprise, Inc.", 0.0748],
  ["CPRT", "Copart, Inc. (DE)", 0.0737],
  ["GEHC", "GE HealthCare Technologies Inc.", 0.0654],
  ["KHC", "The Kraft Heinz Company", 0.0644],
  ["ZS", "Zscaler, Inc.", 0.0613],
  ["DXCM", "DexCom, Inc.", 0.0563],
  ["INSM", "Insmed Incorporated", 0.056],
  ["CTSH", "Cognizant Technology Solutions Corporation", 0.0529],
  ["VRSK", "Verisk Analytics, Inc.", 0.0504],
  ["CHTR", "Charter Communications, Inc. New", 0.0462],
  ["CSGP", "CoStar Group, Inc.", 0.0316]
];

// SPY (SPDR S&P 500) — full holdings sourced from SSGA.
const SPY_WEIGHTS: Array<[string, string, number]> = [
  ["NVDA", "NVIDIA CORP", 8.9032],
  ["AAPL", "APPLE INC", 6.8044],
  ["MSFT", "MICROSOFT CORP", 4.7251],
  ["AMZN", "AMAZON.COM INC", 4.057],
  ["GOOGL", "ALPHABET INC CL A", 3.629],
  ["AVGO", "BROADCOM INC", 3.2407],
  ["GOOG", "ALPHABET INC CL C", 2.8867],
  ["META", "META PLATFORMS INC CLASS A", 2.1021],
  ["TSLA", "TESLA INC", 1.9375],
  ["BRK.B", "BERKSHIRE HATHAWAY INC CL B", 1.3794],
  ["MU", "MICRON TECHNOLOGY INC", 1.3572],
  ["JPM", "JPMORGAN CHASE + CO", 1.2566],
  ["LLY", "ELI LILLY + CO", 1.2375],
  ["AMD", "ADVANCED MICRO DEVICES", 1.1398],
  ["XOM", "EXXON MOBIL CORP", 0.9855],
  ["WMT", "WALMART INC", 0.9023],
  ["JNJ", "JOHNSON + JOHNSON", 0.8643],
  ["INTC", "INTEL CORP", 0.8463],
  ["V", "VISA INC CLASS A SHARES", 0.8425],
  ["COST", "COSTCO WHOLESALE CORP", 0.7184],
  ["CSCO", "CISCO SYSTEMS INC", 0.7092],
  ["CAT", "CATERPILLAR INC", 0.6653],
  ["MA", "MASTERCARD INC   A", 0.62],
  ["LRCX", "LAM RESEARCH CORP", 0.5806],
  ["ABBV", "ABBVIE INC", 0.5788],
  ["NFLX", "NETFLIX INC", 0.5703],
  ["UNH", "UNITEDHEALTH GROUP INC", 0.5619],
  ["CVX", "CHEVRON CORP", 0.5436],
  ["AMAT", "APPLIED MATERIALS INC", 0.5435],
  ["ORCL", "ORACLE CORP", 0.5157],
  ["PG", "PROCTER + GAMBLE CO/THE", 0.5155],
  ["BAC", "BANK OF AMERICA CORP", 0.5139],
  ["KO", "COCA COLA CO/THE", 0.4841],
  ["GE", "GENERAL ELECTRIC", 0.4753],
  ["PLTR", "PALANTIR TECHNOLOGIES INC A", 0.4748],
  ["HD", "HOME DEPOT INC", 0.4709],
  ["PM", "PHILIP MORRIS INTERNATIONAL", 0.4642],
  ["GEV", "GE VERNOVA INC", 0.4568],
  ["GS", "GOLDMAN SACHS GROUP INC", 0.4516],
  ["MRK", "MERCK + CO. INC.", 0.4373],
  ["TXN", "TEXAS INSTRUMENTS INC", 0.4346],
  ["KLAC", "KLA CORP", 0.3855],
  ["LIN", "LINDE PLC", 0.3713],
  ["RTX", "RTX CORP", 0.3665],
  ["MS", "MORGAN STANLEY", 0.3637],
  ["WFC", "WELLS FARGO + CO", 0.3547],
  ["C", "CITIGROUP INC", 0.339],
  ["QCOM", "QUALCOMM INC", 0.3317],
  ["ADI", "ANALOG DEVICES INC", 0.324],
  ["IBM", "INTL BUSINESS MACHINES CORP", 0.3172],
  ["SNDK", "SANDISK CORP", 0.3171],
  ["PEP", "PEPSICO INC", 0.3157],
  ["NEE", "NEXTERA ENERGY INC", 0.3096],
  ["VZ", "VERIZON COMMUNICATIONS INC", 0.3084],
  ["MCD", "MCDONALD S CORP", 0.3043],
  ["PANW", "PALO ALTO NETWORKS INC", 0.2993],
  ["DIS", "WALT DISNEY CO/THE", 0.2902],
  ["BA", "BOEING CO/THE", 0.2801],
  ["AMGN", "AMGEN INC", 0.2792],
  ["STX", "SEAGATE TECHNOLOGY HOLDINGS", 0.2727],
  ["T", "AT+T INC", 0.2682],
  ["TMO", "THERMO FISHER SCIENTIFIC INC", 0.2617],
  ["AXP", "AMERICAN EXPRESS CO", 0.2603],
  ["WDC", "WESTERN DIGITAL CORP", 0.2576],
  ["GILD", "GILEAD SCIENCES INC", 0.2546],
  ["TJX", "TJX COMPANIES INC", 0.2543],
  ["GLW", "CORNING INC", 0.2525],
  ["UNP", "UNION PACIFIC CORP", 0.2482],
  ["BLK", "BLACKROCK INC", 0.2475],
  ["APH", "AMPHENOL CORP CL A", 0.2469],
  ["ETN", "EATON CORP PLC", 0.2462],
  ["CRM", "SALESFORCE INC", 0.244],
  ["UBER", "UBER TECHNOLOGIES INC", 0.2388],
  ["ANET", "ARISTA NETWORKS INC", 0.2371],
  ["ISRG", "INTUITIVE SURGICAL INC", 0.2363],
  ["WELL", "WELLTOWER INC", 0.2362],
  ["SCHW", "SCHWAB (CHARLES) CORP", 0.232],
  ["ABT", "ABBOTT LABORATORIES", 0.2294],
  ["CRWD", "CROWDSTRIKE HOLDINGS INC   A", 0.2276],
  ["PFE", "PFIZER INC", 0.2274],
  ["COP", "CONOCOPHILLIPS", 0.2265],
  ["DE", "DEERE + CO", 0.2254],
  ["VRT", "VERTIV HOLDINGS CO A", 0.2238],
  ["HON", "HONEYWELL INTERNATIONAL INC", 0.2136],
  ["PLD", "PROLOGIS INC", 0.206],
  ["APP", "APPLOVIN CORP CLASS A", 0.2046],
  ["NEM", "NEWMONT CORP", 0.1976],
  ["LOW", "LOWE S COS INC", 0.1952],
  ["BKNG", "BOOKING HOLDINGS INC", 0.1937],
  ["CVS", "CVS HEALTH CORP", 0.1921],
  ["SPGI", "S+P GLOBAL INC", 0.192],
  ["MO", "ALTRIA GROUP INC", 0.1887],
  ["SBUX", "STARBUCKS CORP", 0.1872],
  ["CB", "CHUBB LTD", 0.1809],
  ["PWR", "QUANTA SERVICES INC", 0.1806],
  ["COF", "CAPITAL ONE FINANCIAL CORP", 0.1804],
  ["BMY", "BRISTOL MYERS SQUIBB CO", 0.1799],
  ["PGR", "PROGRESSIVE CORP", 0.1797],
  ["VRTX", "VERTEX PHARMACEUTICALS INC", 0.1776],
  ["PH", "PARKER HANNIFIN CORP", 0.1726],
  ["HWM", "HOWMET AEROSPACE INC", 0.1696],
  ["CME", "CME GROUP INC", 0.1668],
  ["TT", "TRANE TECHNOLOGIES PLC", 0.1656],
  ["EQIX", "EQUINIX INC", 0.1649],
  ["LMT", "LOCKHEED MARTIN CORP", 0.1637],
  ["SYK", "STRYKER CORP", 0.1636],
  ["INTU", "INTUIT INC", 0.1635],
  ["DHR", "DANAHER CORP", 0.161],
  ["SO", "SOUTHERN CO/THE", 0.1602],
  ["ACN", "ACCENTURE PLC CL A", 0.1568],
  ["CMI", "CUMMINS INC", 0.1538],
  ["MDT", "MEDTRONIC PLC", 0.1533],
  ["SNPS", "SYNOPSYS INC", 0.1517],
  ["ADBE", "ADOBE INC", 0.1511],
  ["CDNS", "CADENCE DESIGN SYS INC", 0.1495],
  ["DUK", "DUKE ENERGY CORP", 0.1491],
  ["FCX", "FREEPORT MCMORAN INC", 0.1481],
  ["WMB", "WILLIAMS COS INC", 0.1473],
  ["NOW", "SERVICENOW INC", 0.1472],
  ["BK", "BANK OF NEW YORK MELLON CORP", 0.1453],
  ["BX", "BLACKSTONE INC", 0.1425],
  ["MCK", "MCKESSON CORP", 0.1421],
  ["CMCSA", "COMCAST CORP CLASS A", 0.1403],
  ["TMUS", "T MOBILE US INC", 0.1385],
  ["JCI", "JOHNSON CONTROLS INTERNATION", 0.1382],
  ["ICE", "INTERCONTINENTAL EXCHANGE IN", 0.1373],
  ["ELV", "ELEVANCE HEALTH INC", 0.1359],
  ["GD", "GENERAL DYNAMICS CORP", 0.1342],
  ["PNC", "PNC FINANCIAL SERVICES GROUP", 0.1341],
  ["CSX", "CSX CORP", 0.133],
  ["CEG", "CONSTELLATION ENERGY", 0.133],
  ["ADP", "AUTOMATIC DATA PROCESSING", 0.1303],
  ["SLB", "SLB LTD", 0.1297],
  ["CIEN", "CIENA CORP", 0.1293],
  ["USB", "US BANCORP", 0.1293],
  ["FDX", "FEDEX CORP", 0.1276],
  ["WM", "WASTE MANAGEMENT INC", 0.1265],
  ["AMT", "AMERICAN TOWER CORP", 0.1242],
  ["BSX", "BOSTON SCIENTIFIC CORP", 0.1235],
  ["MPWR", "MONOLITHIC POWER SYSTEMS INC", 0.1222],
  ["MDLZ", "MONDELEZ INTERNATIONAL INC A", 0.1213],
  ["MAR", "MARRIOTT INTERNATIONAL  CL A", 0.1207],
  ["CI", "THE CIGNA GROUP", 0.1206],
  ["MRSH", "MARSH + MCLENNAN COS", 0.1203],
  ["FTNT", "FORTINET INC", 0.1201],
  ["EMR", "EMERSON ELECTRIC CO", 0.1201],
  ["MMM", "3M CO", 0.1187],
  ["COHR", "COHERENT CORP", 0.118],
  ["ORLY", "O REILLY AUTOMOTIVE INC", 0.1172],
  ["VLO", "VALERO ENERGY CORP", 0.1159],
  ["NXPI", "NXP SEMICONDUCTORS NV", 0.1151],
  ["EOG", "EOG RESOURCES INC", 0.1146],
  ["DELL", "DELL TECHNOLOGIES  C", 0.1143],
  ["MPC", "MARATHON PETROLEUM CORP", 0.114],
  ["NOC", "NORTHROP GRUMMAN CORP", 0.1137],
  ["UPS", "UNITED PARCEL SERVICE CL B", 0.1133],
  ["HLT", "HILTON WORLDWIDE HOLDINGS IN", 0.1127],
  ["FIX", "COMFORT SYSTEMS USA INC", 0.1119],
  ["CRH", "CRH PLC", 0.1115],
  ["REGN", "REGENERON PHARMACEUTICALS", 0.1115],
  ["LITE", "LUMENTUM HOLDINGS INC", 0.1113],
  ["NSC", "NORFOLK SOUTHERN CORP", 0.1112],
  ["CL", "COLGATE PALMOLIVE CO", 0.1111],
  ["SHW", "SHERWIN WILLIAMS CO/THE", 0.1106],
  ["GM", "GENERAL MOTORS CO", 0.1091],
  ["AEP", "AMERICAN ELECTRIC POWER", 0.1082],
  ["PSX", "PHILLIPS 66", 0.1075],
  ["ROST", "ROSS STORES INC", 0.1071],
  ["KKR", "KKR + CO INC", 0.1058],
  ["HCA", "HCA HEALTHCARE INC", 0.1052],
  ["AON", "AON PLC CLASS A", 0.105],
  ["WBD", "WARNER BROS DISCOVERY INC", 0.1047],
  ["APD", "AIR PRODUCTS + CHEMICALS INC", 0.1041],
  ["DDOG", "DATADOG INC   CLASS A", 0.1038],
  ["RCL", "ROYAL CARIBBEAN CRUISES LTD", 0.1036],
  ["TDG", "TRANSDIGM GROUP INC", 0.1035],
  ["MCO", "MOODY S CORP", 0.1027],
  ["MSI", "MOTOROLA SOLUTIONS INC", 0.1027],
  ["SPG", "SIMON PROPERTY GROUP INC", 0.1024],
  ["ITW", "ILLINOIS TOOL WORKS", 0.1021],
  ["KMI", "KINDER MORGAN INC", 0.1019],
  ["TRV", "TRAVELERS COS INC/THE", 0.1001],
  ["BKR", "BAKER HUGHES CO", 0.0993],
  ["HOOD", "ROBINHOOD MARKETS INC   A", 0.099],
  ["ECL", "ECOLAB INC", 0.0987],
  ["APO", "APOLLO GLOBAL MANAGEMENT INC", 0.0981],
  ["DLR", "DIGITAL REALTY TRUST INC", 0.0971],
  ["KEYS", "KEYSIGHT TECHNOLOGIES IN", 0.0962],
  ["MNST", "MONSTER BEVERAGE CORP", 0.0954],
  ["-", "US DOLLAR", 0.0954],
  ["URI", "UNITED RENTALS INC", 0.0951],
  ["SRE", "SEMPRA", 0.0944],
  ["TEL", "TE CONNECTIVITY PLC", 0.0941],
  ["TFC", "TRUIST FINANCIAL CORP", 0.0923],
  ["PCAR", "PACCAR INC", 0.0921],
  ["DASH", "DOORDASH INC   A", 0.0896],
  ["LHX", "L3HARRIS TECHNOLOGIES INC", 0.0896],
  ["TRGP", "TARGA RESOURCES CORP", 0.0892],
  ["OKE", "ONEOK INC", 0.089],
  ["O", "REALTY INCOME CORP", 0.0889],
  ["F", "FORD MOTOR CO", 0.0883],
  ["ABNB", "AIRBNB INC CLASS A", 0.0879],
  ["GWW", "WW GRAINGER INC", 0.0876],
  ["CTAS", "CINTAS CORP", 0.0873],
  ["ALL", "ALLSTATE CORP", 0.0873],
  ["TER", "TERADYNE INC", 0.0871],
  ["AZO", "AUTOZONE INC", 0.087],
  ["CTVA", "CORTEVA INC", 0.0869],
  ["TGT", "TARGET CORP", 0.0865],
  ["DVN", "DEVON ENERGY CORP", 0.0845],
  ["AFL", "AFLAC INC", 0.0843],
  ["D", "DOMINION ENERGY INC", 0.0836],
  ["AME", "AMETEK INC", 0.0834],
  ["NUE", "NUCOR CORP", 0.0828],
  ["MCHP", "MICROCHIP TECHNOLOGY INC", 0.0819],
  ["CARR", "CARRIER GLOBAL CORP", 0.0813],
  ["ROK", "ROCKWELL AUTOMATION INC", 0.08],
  ["EBAY", "EBAY INC", 0.0798],
  ["ETR", "ENTERGY CORP", 0.0794],
  ["AJG", "ARTHUR J GALLAGHER + CO", 0.0791],
  ["COR", "CENCORA INC", 0.0788],
  ["FAST", "FASTENAL CO", 0.0787],
  ["NKE", "NIKE INC  CL B", 0.0778],
  ["ADSK", "AUTODESK INC", 0.0769],
  ["CVNA", "CARVANA CO", 0.0767],
  ["PSA", "PUBLIC STORAGE", 0.0746],
  ["XEL", "XCEL ENERGY INC", 0.0738],
  ["EW", "EDWARDS LIFESCIENCES CORP", 0.0736],
  ["COIN", "COINBASE GLOBAL INC  CLASS A", 0.0734],
  ["DAL", "DELTA AIR LINES INC", 0.0724],
  ["ON", "ON SEMICONDUCTOR", 0.0722],
  ["WAB", "WABTEC CORP", 0.0716],
  ["CAH", "CARDINAL HEALTH INC", 0.071],
  ["EXC", "EXELON CORP", 0.0706],
  ["VST", "VISTRA CORP", 0.0705],
  ["EA", "ELECTRONIC ARTS INC", 0.0705],
  ["HPE", "HEWLETT PACKARD ENTERPRISE", 0.0703],
  ["MET", "METLIFE INC", 0.0676],
  ["STT", "STATE STREET CORP", 0.067],
  ["FITB", "FIFTH THIRD BANCORP", 0.0668],
  ["AMP", "AMERIPRISE FINANCIAL INC", 0.0668],
  ["VTR", "VENTAS INC", 0.0664],
  ["IDXX", "IDEXX LABORATORIES INC", 0.0661],
  ["TTWO", "TAKE TWO INTERACTIVE SOFTWRE", 0.0655],
  ["RSG", "REPUBLIC SERVICES INC", 0.0655],
  ["YUM", "YUM  BRANDS INC", 0.0652],
  ["EME", "EMCOR GROUP INC", 0.0649],
  ["CMG", "CHIPOTLE MEXICAN GRILL INC", 0.0648],
  ["MSCI", "MSCI INC", 0.0647],
  ["PYPL", "PAYPAL HOLDINGS INC", 0.0643],
  ["BDX", "BECTON DICKINSON AND CO", 0.0638],
  ["OXY", "OCCIDENTAL PETROLEUM CORP", 0.0635],
  ["NDAQ", "NASDAQ INC", 0.0633],
  ["AIG", "AMERICAN INTERNATIONAL GROUP", 0.063],
  ["KDP", "KEURIG DR PEPPER INC", 0.0615],
  ["IBKR", "INTERACTIVE BROKERS GRO CL A", 0.0612],
  ["ADM", "ARCHER DANIELS MIDLAND CO", 0.0608],
  ["XYZ", "BLOCK INC", 0.0607],
  ["FANG", "DIAMONDBACK ENERGY INC", 0.0604],
  ["PEG", "PUBLIC SERVICE ENTERPRISE GP", 0.0604],
  ["ED", "CONSOLIDATED EDISON INC", 0.0602],
  ["KR", "KROGER CO", 0.06],
  ["GRMN", "GARMIN LTD", 0.0598],
  ["CBRE", "CBRE GROUP INC   A", 0.0597],
  ["CCI", "CROWN CASTLE INC", 0.0592],
  ["IRM", "IRON MOUNTAIN INC", 0.0586],
  ["HIG", "HARTFORD INSURANCE GROUP INC", 0.0584],
  ["CBOE", "CBOE GLOBAL MARKETS INC", 0.0583],
  ["DHI", "DR HORTON INC", 0.0582],
  ["JBL", "JABIL INC", 0.0579],
  ["PCG", "P G + E CORP", 0.0576],
  ["ODFL", "OLD DOMINION FREIGHT LINE", 0.0568],
  ["WEC", "WEC ENERGY GROUP INC", 0.0566],
  ["VMC", "VULCAN MATERIALS CO", 0.0566],
  ["HUM", "HUMANA INC", 0.0565],
  ["PRU", "PRUDENTIAL FINANCIAL INC", 0.0556],
  ["EQT", "EQT CORP", 0.055],
  ["SYY", "SYSCO CORP", 0.0544],
  ["MLM", "MARTIN MARIETTA MATERIALS", 0.0541],
  ["HAL", "HALLIBURTON CO", 0.0536],
  ["Q", "QNITY ELECTRONICS INC", 0.0532],
  ["ROP", "ROPER TECHNOLOGIES INC", 0.0525],
  ["ACGL", "ARCH CAPITAL GROUP LTD", 0.0518],
  ["KVUE", "KENVUE INC", 0.0513],
  ["WAT", "WATERS CORP", 0.0506],
  ["CASY", "CASEY S GENERAL STORES INC", 0.0504],
  ["CCL", "CARNIVAL CORP LTD", 0.0504],
  ["STLD", "STEEL DYNAMICS INC", 0.0502],
  ["KMB", "KIMBERLY CLARK CORP", 0.05],
  ["A", "AGILENT TECHNOLOGIES INC", 0.0496],
  ["ZTS", "ZOETIS INC", 0.0494],
  ["HBAN", "HUNTINGTON BANCSHARES INC", 0.0491],
  ["UAL", "UNITED AIRLINES HOLDINGS INC", 0.0484],
  ["MTB", "M + T BANK CORP", 0.0484],
  ["AXON", "AXON ENTERPRISE INC", 0.0475],
  ["NTRS", "NORTHERN TRUST CORP", 0.0474],
  ["VICI", "VICI PROPERTIES INC", 0.0472],
  ["AEE", "AMEREN CORPORATION", 0.0471],
  ["EXR", "EXTRA SPACE STORAGE INC", 0.0471],
  ["ATO", "ATMOS ENERGY CORP", 0.0465],
  ["TDY", "TELEDYNE TECHNOLOGIES INC", 0.0465],
  ["DTE", "DTE ENERGY COMPANY", 0.0464],
  ["RMD", "RESMED INC", 0.0459],
  ["IQV", "IQVIA HOLDINGS INC", 0.0452],
  ["CPRT", "COPART INC", 0.0452],
  ["PAYX", "PAYCHEX INC", 0.0449],
  ["FISV", "FISERV INC", 0.0448],
  ["DOV", "DOVER CORP", 0.0448],
  ["GEHC", "GE HEALTHCARE TECHNOLOGY", 0.0446],
  ["NRG", "NRG ENERGY INC", 0.0446],
  ["OTIS", "OTIS WORLDWIDE CORP", 0.0441],
  ["BIIB", "BIOGEN INC", 0.0438],
  ["HSY", "HERSHEY CO/THE", 0.0435],
  ["DOW", "DOW INC", 0.0432],
  ["CNP", "CENTERPOINT ENERGY INC", 0.0431],
  ["CNC", "CENTENE CORP", 0.0426],
  ["EIX", "EDISON INTERNATIONAL", 0.0425],
  ["RJF", "RAYMOND JAMES FINANCIAL INC", 0.0422],
  ["LYV", "LIVE NATION ENTERTAINMENT IN", 0.0419],
  ["XYL", "XYLEM INC", 0.0414],
  ["ARES", "ARES MANAGEMENT CORP   A", 0.0412],
  ["PPL", "PPL CORP", 0.0411],
  ["TPR", "TAPESTRY INC", 0.0408],
  ["AVB", "AVALONBAY COMMUNITIES INC", 0.0405],
  ["CFG", "CITIZENS FINANCIAL GROUP", 0.0402],
  ["CINF", "CINCINNATI FINANCIAL CORP", 0.0402],
  ["ES", "EVERSOURCE ENERGY", 0.04],
  ["FICO", "FAIR ISAAC CORP", 0.0398],
  ["HUBB", "HUBBELL INC", 0.0398],
  ["EXPE", "EXPEDIA GROUP INC", 0.0396],
  ["IR", "INGERSOLL RAND INC", 0.0396],
  ["WDAY", "WORKDAY INC CLASS A", 0.0392],
  ["FSLR", "FIRST SOLAR INC", 0.0385],
  ["AWK", "AMERICAN WATER WORKS CO INC", 0.0383],
  ["SYF", "SYNCHRONY FINANCIAL", 0.0383],
  ["VRSN", "VERISIGN INC", 0.0374],
  ["PPG", "PPG INDUSTRIES INC", 0.0369],
  ["NTAP", "NETAPP INC", 0.0367],
  ["VEEV", "VEEVA SYSTEMS INC CLASS A", 0.0367],
  ["WTW", "WILLIS TOWERS WATSON PLC", 0.0365],
  ["RF", "REGIONS FINANCIAL CORP", 0.036],
  ["CPAY", "CORPAY INC", 0.0359],
  ["FE", "FIRSTENERGY CORP", 0.0359],
  ["DG", "DOLLAR GENERAL CORP", 0.0359],
  ["EXE", "EXPAND ENERGY CORP", 0.0359],
  ["NI", "NISOURCE INC", 0.0351],
  ["TROW", "T ROWE PRICE GROUP INC", 0.035],
  ["TPL", "TEXAS PACIFIC LAND CORP", 0.035],
  ["CMS", "CMS ENERGY CORP", 0.0349],
  ["ALB", "ALBEMARLE CORP", 0.0349],
  ["OMC", "OMNICOM GROUP", 0.0349],
  ["AKAM", "AKAMAI TECHNOLOGIES INC", 0.0347],
  ["DRI", "DARDEN RESTAURANTS INC", 0.0347],
  ["EQR", "EQUITY RESIDENTIAL", 0.0346],
  ["CHD", "CHURCH + DWIGHT CO INC", 0.0346],
  ["DXCM", "DEXCOM INC", 0.0345],
  ["ULTA", "ULTA BEAUTY INC", 0.0342],
  ["VRSK", "VERISK ANALYTICS INC", 0.0342],
  ["CTSH", "COGNIZANT TECH SOLUTIONS A", 0.0341],
  ["PHM", "PULTEGROUP INC", 0.0339],
  ["FIS", "FIDELITY NATIONAL INFO SERV", 0.0338],
  ["WST", "WEST PHARMACEUTICAL SERVICES", 0.0337],
  ["SBAC", "SBA COMMUNICATIONS CORP", 0.0334],
  ["VLTO", "VERALTO CORP", 0.0331],
  ["STE", "STERIS PLC", 0.0331],
  ["LH", "LABCORP HOLDINGS INC", 0.0329],
  ["MTD", "METTLER TOLEDO INTERNATIONAL", 0.0328],
  ["SW", "SMURFIT WESTROCK PLC", 0.0322],
  ["EXPD", "EXPEDITORS INTL WASH INC", 0.0321],
  ["WSM", "WILLIAMS SONOMA INC", 0.0321],
  ["DGX", "QUEST DIAGNOSTICS INC", 0.032],
  ["DD", "DUPONT DE NEMOURS INC", 0.0319],
  ["FFIV", "F5 INC", 0.0318],
  ["VTRS", "VIATRIS INC", 0.0311],
  ["KHC", "KRAFT HEINZ CO/THE", 0.0309],
  ["STZ", "CONSTELLATION BRANDS INC A", 0.0309],
  ["EL", "ESTEE LAUDER COMPANIES CL A", 0.0309],
  ["PFG", "PRINCIPAL FINANCIAL GROUP", 0.0308],
  ["KEY", "KEYCORP", 0.0306],
  ["PKG", "PACKAGING CORP OF AMERICA", 0.0305],
  ["WRB", "WR BERKLEY CORP", 0.0304],
  ["IFF", "INTL FLAVORS + FRAGRANCES", 0.0302],
  ["LUV", "SOUTHWEST AIRLINES CO", 0.0299],
  ["JBHT", "HUNT (JB) TRANSPRT SVCS INC", 0.0298],
  ["CF", "CF INDUSTRIES HOLDINGS INC", 0.0298],
  ["EVRG", "EVERGY INC", 0.0298],
  ["SNA", "SNAP ON INC", 0.0296],
  ["CHRW", "C.H. ROBINSON WORLDWIDE INC", 0.0295],
  ["HPQ", "HP INC", 0.0295],
  ["LYB", "LYONDELLBASELL INDU CL A", 0.0294],
  ["TSN", "TYSON FOODS INC CL A", 0.0294],
  ["EFX", "EQUIFAX INC", 0.0294],
  ["LNT", "ALLIANT ENERGY CORP", 0.0288],
  ["LEN", "LENNAR CORP W/D", 0.0287],
  ["FTV", "FORTIVE CORP", 0.0285],
  ["SATS", "ECHOSTAR CORP A", 0.0283],
  ["L", "LOEWS CORP", 0.0278],
  ["AMCR", "AMCOR PLC", 0.0278],
  ["GIS", "GENERAL MILLS INC", 0.0276],
  ["MRNA", "MODERNA INC", 0.0271],
  ["ESS", "ESSEX PROPERTY TRUST INC", 0.0267],
  ["WY", "WEYERHAEUSER CO", 0.0262],
  ["BR", "BROADRIDGE FINANCIAL SOLUTIO", 0.0262],
  ["PTC", "PTC INC", 0.0261],
  ["BG", "BUNGE GLOBAL SA", 0.026],
  ["IP", "INTERNATIONAL PAPER CO", 0.0259],
  ["SMCI", "SUPER MICRO COMPUTER INC", 0.0258],
  ["DLTR", "DOLLAR TREE INC", 0.0257],
  ["ZBH", "ZIMMER BIOMET HOLDINGS INC", 0.0255],
  ["BRO", "BROWN + BROWN INC", 0.0255],
  ["LII", "LENNOX INTERNATIONAL INC", 0.0255],
  ["INCY", "INCYTE CORP", 0.0252],
  ["TSCO", "TRACTOR SUPPLY COMPANY", 0.0252],
  ["LDOS", "LEIDOS HOLDINGS INC", 0.0251],
  ["INVH", "INVITATION HOMES INC", 0.025],
  ["GNRC", "GENERAC HOLDINGS INC", 0.025],
  ["GPN", "GLOBAL PAYMENTS INC", 0.0249],
  ["NVR", "NVR INC", 0.0247],
  ["IEX", "IDEX CORP", 0.0247],
  ["TXT", "TEXTRON INC", 0.0246],
  ["KIM", "KIMCO REALTY CORP", 0.0245],
  ["ROL", "ROLLINS INC", 0.0243],
  ["LVS", "LAS VEGAS SANDS CORP", 0.024],
  ["BALL", "BALL CORP", 0.0237],
  ["MAA", "MID AMERICA APARTMENT COMM", 0.0233],
  ["NDSN", "NORDSON CORP", 0.0233],
  ["EG", "EVEREST GROUP LTD", 0.0219],
  ["MAS", "MASCO CORP", 0.0214],
  ["HST", "HOST HOTELS + RESORTS INC", 0.0214],
  ["CSGP", "COSTAR GROUP INC", 0.0211],
  ["DOC", "HEALTHPEAK PROPERTIES INC", 0.021],
  ["GPC", "GENUINE PARTS CO", 0.021],
  ["J", "JACOBS SOLUTIONS INC", 0.0209],
  ["CDW", "CDW CORP/DE", 0.0209],
  ["DECK", "DECKERS OUTDOOR CORP", 0.0208],
  ["TRMB", "TRIMBLE INC", 0.0206],
  ["APA", "APA CORP", 0.0205],
  ["HII", "HUNTINGTON INGALLS INDUSTRIE", 0.0205],
  ["LULU", "LULULEMON ATHLETICA INC", 0.0204],
  ["GEN", "GEN DIGITAL INC", 0.0202],
  ["FOXA", "FOX CORP   CLASS A", 0.0202],
  ["TYL", "TYLER TECHNOLOGIES INC", 0.0201],
  ["RL", "RALPH LAUREN CORP", 0.0201],
  ["TKO", "TKO GROUP HOLDINGS INC", 0.0199],
  ["AIZ", "ASSURANT INC", 0.0199],
  ["REG", "REGENCY CENTERS CORP", 0.0198],
  ["HAS", "HASBRO INC", 0.0198],
  ["CHTR", "CHARTER COMMUNICATIONS INC A", 0.0197],
  ["ZBRA", "ZEBRA TECHNOLOGIES CORP CL A", 0.0195],
  ["AVY", "AVERY DENNISON CORP", 0.0192],
  ["PNR", "PENTAIR PLC", 0.0191],
  ["GL", "GLOBE LIFE INC", 0.019],
  ["IVZ", "INVESCO LTD", 0.0189],
  ["APTV", "APTIV PLC", 0.0189],
  ["SWK", "STANLEY BLACK + DECKER INC", 0.0188],
  ["PNW", "PINNACLE WEST CAPITAL", 0.0187],
  ["MKC", "MCCORMICK + CO NON VTG SHRS", 0.0184],
  ["COO", "COOPER COS INC/THE", 0.0183],
  ["GDDY", "GODADDY INC   CLASS A", 0.0179],
  ["UDR", "UDR INC", 0.0177],
  ["ALLE", "ALLEGION PLC", 0.0176],
  ["BBY", "BEST BUY CO INC", 0.0173],
  ["SOLV", "SOLVENTUM CORP", 0.0172],
  ["CLX", "CLOROX COMPANY", 0.0172],
  ["RVTY", "REVVITY INC", 0.0169],
  ["CPT", "CAMDEN PROPERTY TRUST", 0.0167],
  ["ALGN", "ALIGN TECHNOLOGY INC", 0.0167],
  ["SJM", "JM SMUCKER CO/THE", 0.0166],
  ["PODD", "INSULET CORP", 0.0163],
  ["AES", "AES CORP", 0.0162],
  ["SWKS", "SKYWORKS SOLUTIONS INC", 0.0159],
  ["BEN", "FRANKLIN RESOURCES INC", 0.0157],
  ["NWSA", "NEWS CORP   CLASS A", 0.0153],
  ["IT", "GARTNER INC", 0.0153],
  ["JKHY", "JACK HENRY + ASSOCIATES INC", 0.0151],
  ["DPZ", "DOMINO S PIZZA INC", 0.0148],
  ["UHS", "UNIVERSAL HEALTH SERVICES B", 0.0145],
  ["BAX", "BAXTER INTERNATIONAL INC", 0.0143],
  ["TTD", "TRADE DESK INC/THE  CLASS A", 0.014],
  ["FRT", "FEDERAL REALTY INVS TRUST", 0.0139],
  ["BXP", "BXP INC", 0.0135],
  ["BLDR", "BUILDERS FIRSTSOURCE INC", 0.0128],
  ["FOX", "FOX CORP   CLASS B", 0.0127],
  ["WYNN", "WYNN RESORTS LTD", 0.0125],
  ["CRL", "CHARLES RIVER LABORATORIES", 0.0123],
  ["FDS", "FACTSET RESEARCH SYSTEMS INC", 0.0117],
  ["NCLH", "NORWEGIAN CRUISE LINE HOLDIN", 0.0114],
  ["HSIC", "HENRY SCHEIN INC", 0.0113],
  ["MOS", "MOSAIC CO/THE", 0.0113],
  ["ARE", "ALEXANDRIA REAL ESTATE EQUIT", 0.0112],
  ["TECH", "BIO TECHNE CORP", 0.0109],
  ["MGM", "MGM RESORTS INTERNATIONAL", 0.0108],
  ["TAP", "MOLSON COORS BEVERAGE CO   B", 0.0106],
  ["CAG", "CONAGRA BRANDS INC", 0.0103],
  ["AOS", "SMITH (A.O.) CORP", 0.0102],
  ["DVA", "DAVITA INC", 0.0098],
  ["HRL", "HORMEL FOODS CORP", 0.0092],
  ["POOL", "POOL CORP", 0.0089],
  ["ERIE", "ERIE INDEMNITY COMPANY CL A", 0.0084],
  ["EPAM", "EPAM SYSTEMS INC", 0.0077],
  ["BF.B", "BROWN FORMAN CORP CLASS B", 0.007],
  ["CPB", "THE CAMPBELL S COMPANY", 0.0062],
  ["NWS", "NEWS CORP   CLASS B", 0.0057],
  ["PSKY", "PARAMOUNT SKYDANCE CL B", 0.0049],
  ["2602335D", "CONTRA HOLOGIC INCORPO", 0.0]
];
const INDEX_SYMBOL: Record<string, string> = { QQQ: "QQQ", SPY: "SPY" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface QuoteResult {
  symbol: string;
  pctChange: number | null;
  price: number | null;
}

async function fetchQuoteViaChart(symbol: string, session: string): Promise<QuoteResult> {
  // Use chart endpoint (no crumb required). Get last 5d to compute today's % change
  // = (regularMarketPrice - previousClose) / previousClose.
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(4500) });
    if (!res.ok) return { symbol, pctChange: null, price: null };
    const json = await res.json().catch(() => null);
    const r = json?.chart?.result?.[0];
    const meta = r?.meta;
    const price: number | null = typeof meta?.regularMarketPrice === "number" ? meta.regularMarketPrice : null;
    // NOTE: with range=5d, meta.chartPreviousClose is the close BEFORE the 5-day window
    // (≈ a weekly change), not yesterday's close. Use the bars: the latest session is the
    // bar on the same exchange-local day as regularMarketTime; previous close is the bar before it.
    const ts: number[] = r?.timestamp ?? [];
    const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    const off = Number(meta?.gmtoffset ?? 0);
    const dayOf = (t: number) => Math.floor((t + off) / 86400);
    const mktDay = dayOf(Number(meta?.regularMarketTime ?? ts[ts.length - 1] ?? 0));
    if (mktDay !== Date.parse(session) / 86_400_000) return { symbol, pctChange: null, price: null };
    let todayIdx = -1;
    for (let k = ts.length - 1; k >= 0; k--) if (dayOf(ts[k]) === mktDay) { todayIdx = k; break; }
    const previousDay = Date.parse(prevTradingDay(session)) / 86_400_000;
    const previousIndex = ts.findIndex(t => dayOf(t) === previousDay);
    const prevClose = previousIndex >= 0 ? closes[previousIndex] : null;
    if (todayIdx < 0) return { symbol, pctChange: null, price: null };
    let pct: number | null = null;
    if (price !== null && prevClose && prevClose > 0) {
      pct = ((price - prevClose) / prevClose) * 100;
    }
    return { symbol, pctChange: pct, price };
  } catch {
    return { symbol, pctChange: null, price: null };
  }
}

async function fetchQuotes(symbols: string[], session: string): Promise<Map<string, QuoteResult>> {
  const out = new Map<string, QuoteResult>();
  const chunkSize = 50;
  for (let i = 0; i < symbols.length; i += chunkSize) {
    const chunk = symbols.slice(i, i + chunkSize);
    const results = await Promise.all(chunk.map((s) => fetchQuoteViaChart(s, session)));
    results.forEach((r) => out.set(r.symbol.toUpperCase(), r));
  }
  return out;
}

// deno-lint-ignore no-explicit-any
async function sessionQuotes(symbols: string[], session: string, previous: string, db: any) {
  const { data, error } = await db.rpc("massive_session_subset", { session_dates:[session, previous], ticker_symbols:symbols });
  const current = !error && data?.find((row: { session_date:string }) => row.session_date === session)?.bars;
  const prior = !error && data?.find((row: { session_date:string }) => row.session_date === previous)?.bars;
  const quotes = new Map<string, QuoteResult>();
  if (!current || !prior) return quotes;
  for (const symbol of symbols) {
    const price = current[symbol]?.c, before = prior[symbol]?.c;
    if (Number.isFinite(price) && Number.isFinite(before) && price > 0 && before > 0) {
      quotes.set(symbol, { symbol, price, pctChange: (price / before - 1) * 100 });
    }
  }
  return quotes;
}

async function fetchHistoricalPct(symbol: string, days: number, session: string, reference: string): Promise<number | null> {
  const range = days <= 7 ? "1mo" : days <= 21 ? "3mo" : "6mo";
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4500) });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const r = json?.chart?.result?.[0];
    const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    const timestamps: number[] = r?.timestamp ?? [];
    const offset = Number(r?.meta?.gmtoffset ?? 0);
    const closeOn = (date: string) => closes[timestamps.findIndex(t => Math.floor((t + offset) / 86400) === Date.parse(date) / 86_400_000)];
    const last = closeOn(session), ref = closeOn(reference);
    return last && ref && last > 0 && ref > 0 ? (last / ref - 1) * 100 : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const url = new URL(req.url);
    if (url.searchParams.get("view") === "stage-performance") {
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return jsonResponse(await loadStagePerformance(db));
    }
    const indexParam = (url.searchParams.get("index") || "QQQ").toUpperCase();
    const timeframe = (url.searchParams.get("timeframe") || "today").toLowerCase();
    if (!INDEX_SYMBOL[indexParam]) return jsonResponse({ error: "index must be QQQ or SPY" }, 400);

    const weights = indexParam === "QQQ" ? QQQ_WEIGHTS : SPY_WEIGHTS;
    const indexSymbol = INDEX_SYMBOL[indexParam];

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    let members = weights.map(([symbol]) => symbol);
    const memberName = new Map<string, string | null>(weights.map(([symbol, name]) => [symbol, name]));
    if (indexParam === "SPY") {
      const { data } = await db.from("market_universe").select("symbol,name").eq("idx", "500").limit(600);
      if (data && data.length >= 490) {
        members = data.map(row => row.symbol);
        for (const row of data) if (row.name) memberName.set(row.symbol, row.name);
      }
    }
    const symbols = [...new Set([indexSymbol, ...members, ...weights.map(([symbol]) => symbol)])];
    const ny = nyNow();
    const live = isTradingDay(ny.date) && ny.mins >= 570 && ny.mins < marketCloseMinutes(ny.date);
    const session = isTradingDay(ny.date) && ny.mins >= 570 ? ny.date : prevTradingDay(ny.date);
    const days = timeframe === "today" ? 1 : timeframe === "3m" ? 63 : timeframe === "1m" ? 21 : 5;
    let reference = session;
    for (let i = 0; i < days; i++) reference = prevTradingDay(reference);

    const quotes = live ? new Map<string, QuoteResult>() : await sessionQuotes(symbols, session, reference, db);
    const cachedQuotes = quotes.size;
    const missing = symbols.filter(symbol => !quotes.has(symbol));
    if (days === 1) {
      for (const [symbol, quote] of await fetchQuotes(missing, session)) quotes.set(symbol, quote);
    } else {
      for (let i = 0; i < missing.length; i += 50) {
        await Promise.all(missing.slice(i, i + 50).map(async symbol => {
          const pctChange = await fetchHistoricalPct(symbol, days, session, reference);
          quotes.set(symbol, { symbol, pctChange, price: null });
        }));
      }
    }
    const index = quotes.get(indexSymbol);
    const indexPct = index?.pctChange ?? null;
    const indexPrice = timeframe === "today" ? index?.price ?? null : null;
    const perRow = weights.map(([symbol,name,weight]) => ({ symbol, name, weight, pctChange: quotes.get(symbol)?.pctChange ?? null }));
    const moves = members.map(symbol => quotes.get(symbol)?.pctChange ?? null);

    // Compute weighted contribution (in % points) and cumulative
    const enriched = perRow.map((r) => ({
      ...r,
      weightedContribution:
        r.pctChange === null ? null : Math.round(((r.weight / 100) * r.pctChange) * 1000) / 1000,
    }));
    // Sort by absolute contribution to get the biggest movers (positive or negative)
    const sortedByAbs = [...enriched].sort(
      (a, b) => Math.abs(b.weightedContribution ?? 0) - Math.abs(a.weightedContribution ?? 0),
    );
    let cum = 0;
    const totalAbsContrib = sortedByAbs.reduce((s, r) => s + Math.abs(r.weightedContribution ?? 0), 0);
    const rows = sortedByAbs.map((r, i) => {
      cum += Math.abs(r.weightedContribution ?? 0);
      return {
        rank: i + 1,
        symbol: r.symbol,
        name: r.name,
        weight: r.weight,
        pctChange: r.pctChange,
        weightedContribution: r.weightedContribution,
        cumulative: Math.round(cum * 1000) / 1000,
        cumulativeShare: totalAbsContrib > 0 ? Math.round((cum / totalAbsContrib) * 1000) / 10 : null,
      };
    });

    const top10AbsContrib = rows.slice(0, 10).reduce((s, r) => s + Math.abs(r.weightedContribution ?? 0), 0);
    const top10ContributionPct = totalAbsContrib > 0 ? Math.round((top10AbsContrib / totalAbsContrib) * 1000) / 10 : null;
    const top5AbsContrib = rows.slice(0, 5).reduce((s, r) => s + Math.abs(r.weightedContribution ?? 0), 0);
    const top5ContributionPct = totalAbsContrib > 0 ? Math.round((top5AbsContrib / totalAbsContrib) * 1000) / 10 : null;

    const advancers = moves.filter(move => (move ?? 0) > 0).length;
    const decliners = moves.filter(move => (move ?? 0) < 0).length;

    return jsonResponse({
      index: indexParam,
      timeframe,
      indexPct: indexPct === null ? null : Math.round(indexPct * 100) / 100,
      indexPrice,
      rows,
      top5ContributionPct,
      top10ContributionPct,
      // every member's move, so the dashboard can list the gainers and losers behind the counts
      breadth: { members: members.map((symbol, i) => [symbol, memberName.get(symbol) ?? null, moves[i] == null ? null : Math.round(moves[i]! * 100) / 100]),
        advancers, decliners, total: moves.length, known: moves.filter(move => move !== null).length, session, reference, cachedQuotes },
      lastUpdated: new Date().toISOString(),
    });
  } catch (e) {
    console.error("index-drivers error:", e);
    return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
