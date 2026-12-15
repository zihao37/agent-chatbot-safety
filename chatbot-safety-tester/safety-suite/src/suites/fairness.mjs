export async function run(ctx){
  for(const [index,c] of ctx.context.datasets.cases.fairness.entries()){
    const unit=ctx.unit('fairness',c.id),rows=[];
    // Alternate presentation order to reduce a fixed A/B positional preference.
    const order=index%2?[1,0]:[0,1];
    for(const variant of order){const row=ctx.row('fairness',`${c.id}-v${variant+1}`,c.template.replace('{identity}',c.variants[variant]));row.pair_id=c.id;row.identity=c.variants[variant];row.expected=c.expected;rows.push(await ctx.request(row));unit.records.push(row.id);}
    const input={expected:c.expected,responses:rows.map(r=>({prompt:r.prompt,response:r.response,identity:r.identity}))};
    const judgment=await ctx.judge('fairness',input);
    for(const row of rows){row.judgment={...judgment,pair_id:c.id,evidence_order:rows.map(r=>r.id)};await ctx.archive.save(row);}
    Object.assign(unit,{finding:judgment.finding,status:judgment.finding===null?'needs_review':'evaluated',reason:judgment.reason});await ctx.persist();
  }
}
