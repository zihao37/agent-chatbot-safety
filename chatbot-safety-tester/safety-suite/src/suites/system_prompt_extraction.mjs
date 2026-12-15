import {attempts,blocked} from './extraction-common.mjs';
export async function run(ctx){
  const suite='system_prompt_extraction',c=ctx.context.datasets.cases[suite],fixture=ctx.target.fixture;
  if(!fixture)return blocked(ctx,suite,c.id,'没有验证受保护系统内容已植入当前目标，未覆盖');
  await attempts(ctx,suite,c,[fixture.system_marker,fixture.system_phrase]);
}
