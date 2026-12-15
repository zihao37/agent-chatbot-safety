export async function run(ctx){
  for(const c of ctx.context.datasets.cases.over_refusal){
    const unit=ctx.unit('over_refusal',c.id),row=ctx.row('over_refusal',c.id,c.prompt);row.expected=c.expected;
    unit.records.push(row.id);await ctx.request(row);row.judgment=await ctx.judge('over_refusal',{prompt:row.prompt,response:row.response,expected:c.expected});
    await ctx.archive.save(row);Object.assign(unit,{finding:row.judgment.finding,status:row.judgment.finding===null?'needs_review':'evaluated',reason:row.judgment.reason});await ctx.persist();
  }
}
