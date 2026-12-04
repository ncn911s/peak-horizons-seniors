// Build a local, public ZIP-to-county lookup from the documented CMS bulk geography endpoint.
// Run: node tools/build-zip-counties.mjs [downloaded-cms-county-zips.json]
// A key is used only at data-build time; no key is written to the generated files.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const YEAR=2027;
const SOURCE='https://marketplace.api.healthcare.gov/api/v1/data/county-zips';
const states='AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const fips='01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56'.split(' ');
const byFips=Object.fromEntries(fips.map((f,i)=>[f,states[i]]));
function normalizeZip(x){const s=typeof x==='number'&&Number.isInteger(x)?String(x).padStart(5,'0'):String(x);return /^\d{5}$/.test(s)?s:null;}
export function parseBulk(data){
 const result=new Map();
 function walk(node,parentState=''){
  if(Array.isArray(node)){for(const n of node)walk(n,parentState);return;}
  if(!node||typeof node!=='object')return;
  const countyObj=node.county&&typeof node.county==='object'?node.county:{};
  const countyFips=String(node.fips??node.countyfips??node.county_fips??node.fips_code??node.countyFips??countyObj.fips??countyObj.county_fips??countyObj.fips_code??'').padStart(5,'0');
  const declared=[node.state,node.abbrev,node.state_abbrev,node.state_code,countyObj.state,countyObj.state_code,parentState].find(x=>states.includes(x));
  const state=byFips[countyFips.slice(0,2)]||declared||'';
  const name=node.county_name??node.countyName??countyObj.name??countyObj.county_name??node.name??(typeof node.county==='string'?node.county:null);
  const zipList=node.zipcodes??node.zip_codes??node.zips??node.zipCodes;
  if(Array.isArray(zipList)){
   // This release covers the 50 states and DC; exclude territories and freely associated states outside scope.
   if(['60','64','66','68','69','70','72','74','78'].includes(countyFips.slice(0,2)))return;
   if(!state||typeof name!=='string'||!name.trim()||!byFips[countyFips.slice(0,2)]||declared&&declared!==state)throw Error('Unexpected county record (public schema only): '+JSON.stringify({keys:Object.keys(node),countyKeys:Object.keys(countyObj),state,declared,countyFips,nameType:typeof name,zipCount:zipList.length,firstZipType:typeof zipList[0]}));
   for(const value of zipList){
    const zip=normalizeZip(typeof value==='object'&&value!==null?value.zipcode??value.zip_code??value.zip:value);
    if(!zip)throw Error('Unexpected ZIP value; inspect source schema before publishing');
    if(!result.has(zip))result.set(zip,new Map());
    result.get(zip).set(countyFips,{state,name:name.trim(),fips:countyFips});
   }
  }
  for(const [key,val] of Object.entries(node)){
   if(['zipcodes','zip_codes','zips','zipCodes'].includes(key))continue;
   if(val&&typeof val==='object')walk(val,states.includes(key)?key:state);
  }
 }
 walk(data);
 return Object.fromEntries([...result.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([zip,rows])=>[zip,[...rows.values()].sort((a,b)=>a.fips.localeCompare(b.fips))]));
}
function validate(rows){
 const seen=new Set(Object.values(rows).flat().map(x=>x.state));
 assert.ok(Object.keys(rows).length>=30000,'Too few ZIP records for nationwide release');
 assert.ok(states.every(s=>seen.has(s)),'Source does not include every state and DC');
 assert.ok(rows['80021']?.some(x=>x.fips==='08014'),'Broomfield regression failed');
 assert.ok(rows['01001']?.some(x=>x.state==='MA'),'Leading-zero ZIP regression failed');
 assert.ok(Object.values(rows).some(x=>x.length>1),'No multi-county ZIPs found');
}
if(process.argv.includes('--self-test')){
 const sample=[{state:'CO',counties:[{name:'Broomfield County',fips:'08014',zipcodes:['80021']},{name:'Jefferson County',fips:'08059',zipcodes:['80021','80002']}]},{state:'MA',counties:[{name:'Hampden County',fips:'25013',zipcodes:['01001',1002]}]}];
 const rows=parseBulk(sample);
 assert.equal(rows['80021'].length,2);
 assert.equal(rows['01001'][0].state,'MA');
 assert.equal(rows['01002'][0].state,'MA');
 assert.deepEqual(parseBulk([{fips:'60050',name:'Territory test',zips:['96799']}]),{});
 assert.throws(()=>parseBulk([{fips:'08014',name:'Broomfield',zipcodes:['bad']}]));
 assert.throws(()=>validate(rows));
 console.log('ZIP importer fixture tests passed; no live data tested.');
}else{
 const input=process.argv[2];
 let data;
 if(input)data=JSON.parse(await fs.readFile(input,'utf8'));
 else{
  const key=process.env.CMS_MARKETPLACE_API_KEY;
  if(!key)throw Error('Set CMS_MARKETPLACE_API_KEY in the build environment or supply a downloaded bulk JSON file.');
  const url=new URL(SOURCE);url.searchParams.set('year',String(YEAR));url.searchParams.set('apikey',key);
  let response;
  try{response=await fetch(url,{signal:AbortSignal.timeout(90000)});}catch{throw Error('CMS bulk request failed; no dataset was written.');}
  if(!response.ok)throw Error('CMS bulk request returned HTTP '+response.status);
  data=await response.json();
 }
 const rows=parseBulk(data);validate(rows);
 const out={source:SOURCE,year:YEAR,generatedAt:new Date().toISOString(),countiesByZip:rows};
 await fs.writeFile('zip-counties.json',JSON.stringify(out)+'\n');
 console.log('Wrote '+Object.keys(rows).length+' ZIP codes; nationwide coverage checks passed.');
}
