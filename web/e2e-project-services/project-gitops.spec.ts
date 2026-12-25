import {expect,test,type Page} from '@playwright/test'

async function setup(page:Page,language='en-US',theme='dark',gitops=true){
 await page.addInitScript(({language,theme})=>{localStorage.setItem('suma-language',language);localStorage.setItem('suma-theme',theme);localStorage.setItem('suma-node','local')},{language,theme})
 const writes:{path:string;body:Record<string,unknown>}[]=[]
 const record={id:1,operation:'check',status:'succeeded',task_id:'check',actor:'Admin',revision:1,commit_sha:'a'.repeat(40),commit_message:'Update app',config_hash:'b'.repeat(64),created_at:'2026-11-01T00:00:00Z',failure_reason:''}
 let mode=gitops
 let config={configured:gitops,enabled:gitops,revision:gitops?1:0,repository:{clone_url:'https://git.example.test/app.git',ref_type:'branch',ref:'main',compose_files:['compose.yml','override.yml'],environment_file:'',authentication:{source:'none'}},environment:gitops?[{name:'API_TOKEN',has_value:true}]:[],registry_credential_ids:[],deployment_timeout:120,sync_interval_seconds:300,automation_enabled:false,reconcile_mode:'manual',auto_rollback:false,initial_application_required:true,webhook_enabled:false,candidate:gitops?record:undefined,applied:undefined as typeof record|undefined}
 let storedVariables:Record<string,string>={API_TOKEN:'private-value'}
 const storeVariables=(variables:{name:string;value?:string}[])=>{storedVariables=Object.fromEntries(variables.map(row=>[row.name,row.value??storedVariables[row.name]??'']));return variables.map(row=>({name:row.name,has_value:true}))}
 const source='services:\n  app:\n    image: busybox:stable\n    environment:\n      API_TOKEN: ${API_TOKEN}\n'
 await page.route('**/api/v1/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','')
  const body=request.method()==='GET'?{}:request.postDataJSON()??{}
  if(request.method()!=='GET')writes.push({path,body})
  if(request.method()==='PUT' && path.includes('/gitops') && body.expected_revision!==config.revision)return route.fulfill({status:409,json:{code:20902,message:'CD configuration changed',data:null}})
  let data:unknown=[]
  if(path==='/auth/status')data={needs_setup:false}
  else if(path==='/auth/session')data={id:1,username:'admin'}
  else if(path==='/settings')data={'general.timezone':'Asia/Shanghai'}
  else if(path==='/nodes')data=[{id:'local',name:'Local',enabled:true,connection_type:'unix',status:'online',group_ids:[1]}]
  else if(path==='/node-groups')data=[{id:1,name:'Default',is_default:true}]
  else if(path==='/notifications/inbox')data={items:[],unread:0}
  else if(path==='/nodes/local/projects/compose/app')data={name:'app',backend:'compose',managed:true,deployment_mode:mode?'cd':'manual',capabilities:['view','edit','deploy','services','logs'],status:'running',revision:'manual-r1',compose:source,environment:'APP_ENV=production\n',declared_service_names:['app'],metadata:{origin:'created',last_deployed_at:record.created_at}}
  else if(path.endsWith('/gitops') && request.method()==='GET')data={...config,webhook_secret:undefined}
  else if(path.endsWith('/gitops') && request.method()==='PUT'){mode=true;config={...config,...body,configured:true,enabled:true,revision:config.revision+1,environment:storeVariables(body.environment as {name:string;value?:string}[])} as typeof config;data={...config,webhook_secret:undefined}}
  else if(path.endsWith('/gitops/drift'))data={status:'healthy',reason:'hash_and_health_match'}
  else if(path.endsWith('/gitops/preview'))data={record_id:record.id,commit_sha:record.commit_sha,applied:!!config.applied,compose:source,files:[{path:'compose.yml',content:source},{path:'override.yml',content:'services: {app: {restart: unless-stopped}}'}],repository_environment:'APP_ENV=production\nPASSWORD=repository-private\n'}
  else if(path.endsWith('/gitops/records')) { const rows = [...config.applied ? [config.applied] : [], ...new URL(request.url()).searchParams.get('include_checks') === 'true' ? [record] : []]; data={items: rows,total:rows.length} }
  else if(path.endsWith('/gitops/environment/values'))data=storedVariables
  else if(path.endsWith('/gitops/environment')&&request.method()==='PUT'){config={...config,revision:config.revision+1,environment:storeVariables(body.environment as {name:string;value?:string}[])};data=config}
  else if(path.endsWith('/gitops/apply')){config={...config,initial_application_required:false,applied:{...record,id:2,operation:'apply'}};data={id:'apply-task'}}
  else if(path.endsWith('/gitops/detach')){mode=false;config={...config,enabled:false,automation_enabled:false};data={id:'detach-task'}}
  else if(path.endsWith('/gitops/automation')){config={...config,revision:config.revision+1,automation_enabled:body.enabled===true};data=config}
  else if(path.endsWith('/gitops/release-plans') && request.method()==='POST')data={id:'prepare-task',status:'success',message:'Prepared'}
  else if(path.endsWith('/gitops/release-plans') || path.endsWith('/gitops/release-plans/'+ 'f'.repeat(32)))data={id:'f'.repeat(32),expires_at:new Date(Date.now()+600000).toISOString(),operation:'deploy',commit_sha:record.commit_sha,commit_message:'Update app',compose_files:['compose.yml'],images_pinned:true,auto_rollback:false,deployment_timeout:120,nodes:[{node_id:'local',node_name:'Local',previous_commit:'',changed:true,runtime_healthy:true,health_checked:true,can_restore:false,compose_before:'',compose_after:source,images:[{service:'app',declared:'busybox:stable',previous:'',reference:'busybox@sha256:'+'7'.repeat(64),platform:'linux/amd64',changed:true}],services:[{name:'app',action:'create'}],environment:[{name:'API_TOKEN',action:'modify'}]}]}
  else if(path.endsWith('/confirm')){config={...config,initial_application_required:false,applied:{...record,id:2,operation:'apply'}};data={id:'apply-task',status:'success',message:'Completed'}}
  else if(path.endsWith('/children') || path.endsWith('/logs'))data=[]
  else if(path.includes('/tasks/'))data={id:path.split('/').pop(),status:'success',message:'Completed',progress:100,result:{record_id:2}}
  return route.fulfill({json:{code:0,message:'',data}})
 })
 await page.goto('/projects/compose/app')
 await expect(page.getByRole('tab',{name:/^(发布|Publish)$/})).toBeVisible()
 return {writes,zh:language==='zh-CN',setRevision:(revision:number)=>{config={...config,revision}}}
}

test('GitOps grants registry access before saving and preparing a release', async ({page}) => {
 const {writes} = await setup(page)
 const credential = {id: 1, name: 'Private Registry', server_address: 'registry.example.test', authorized_node_ids: null as string[] | null}
 const grantsPath = '/credentials/registries/node-grants'
 await page.route('**/api/v1/credentials/registries', route => route.fulfill({json: {code: 0, data: [credential]}}))
 await page.route(`**/api/v1${grantsPath}`, async route => {
  writes.push({path: grantsPath, body: route.request().postDataJSON()})
  credential.authorized_node_ids = ['local']
  await route.fulfill({json: {code: 0, data: {}}})
 })
 await page.getByRole('tab', {name: 'Publish', exact: true}).click()
 await page.getByRole('button', {name: 'Release settings', exact: true}).click()
 await page.getByRole('button', {name: 'Registry credentials', exact: true}).click()
 await page.getByRole('checkbox', {name: /^Private Registry/}).check()
 await page.getByRole('button', {name: 'Done', exact: true}).click()
 const prepare = page.getByRole('button', {name: 'Save and prepare release', exact: true})
 const dialog = page.getByRole('dialog', {name: 'Grant access to target nodes?'})
 await prepare.click()
 await expect(dialog.getByRole('listitem')).toHaveText('Private Registry (registry.example.test) → Local')
 await dialog.getByRole('button', {name: 'Cancel'}).click()
 await expect(dialog).toBeHidden()
 expect(writes).toEqual([])
 await prepare.click()
 await dialog.getByRole('button', {name: 'Grant and save'}).click()
 await expect.poll(() => writes.map(write => write.path)).toEqual([grantsPath, '/nodes/local/projects/compose/app/gitops', '/nodes/local/projects/compose/app/gitops/release-plans'])
 expect(writes[0].body).toEqual({grants: [{credential_id: 1, node_ids: ['local']}]})
 expect(writes[1].body).toMatchObject({registry_credential_ids: [1]})
})

for(const language of ['en-US','zh-CN'])for(const theme of ['dark','light'])for(const width of [390,1440]){
 test(`GitOps read-only layout ${language} ${theme} ${width}`,async({page})=>{
  await page.setViewportSize({width,height:1000});const {zh}=await setup(page,language,theme)
  const workspace=page.getByTestId('project-configuration')
  await expect(workspace.getByRole('tab',{name:zh?'可视化':'Visual',exact:true})).toBeVisible()
  await expect(workspace.getByRole('tab',{name:'.env',exact:true})).toBeVisible()
  await expect(workspace.getByRole('button',{name:zh?'添加服务':'Add service',exact:true})).toBeHidden()
  await expect(page.getByRole('button',{name:zh?'拉取并重建':'Pull & recreate',exact:true})).toHaveCount(0)
  await workspace.getByRole('tab',{name:zh?'端口':'Ports',exact:true}).click()
  await expect(workspace.getByRole('tab',{name:zh?'端口':'Ports',exact:true})).toHaveAttribute('aria-selected','true')
  await workspace.getByRole('tab',{name:zh?'源码':'Compose',exact:true}).click()
  const trigger=workspace.getByLabel(zh?'源码文件':'Source file');await trigger.click()
  const menu=page.locator('[data-slot="select-content"]:visible');await expect(menu).toBeVisible();await menu.evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))})
  const anchor=await trigger.boundingBox(),bounds=await menu.boundingBox();expect(Math.abs(anchor!.width-bounds!.width)).toBeLessThanOrEqual(1);expect(bounds!.y>=anchor!.y+anchor!.height-1||bounds!.y+bounds!.height<=anchor!.y+1).toBe(true)
  await page.getByRole('option',{name:'override.yml',exact:true}).click()
  await workspace.getByRole('tab',{name:'.env',exact:true}).click();await expect(page.getByTestId('gitops-environment')).toBeVisible()
  await expect(page.getByLabel(`${zh?'变量值':'Variable value'} 1`,{exact:true})).toHaveAttribute('type','password')
  const publishTab = page.getByRole('tab', {name: zh ? '发布' : 'Publish', exact: true})
  await publishTab.click()
  await page.getByRole('button', {name: zh ? '发布设置' : 'Release settings', exact: true}).click()
  const settings = page.getByTestId('project-gitops').getByRole('region', {name: zh ? '发布设置' : 'Release settings', exact: true})
  await expect(settings.getByRole('heading', {name: zh ? 'Git 来源与连通性' : 'Git source & connectivity', exact: true})).toBeVisible()
  await expect(settings.getByRole('heading', {name: zh ? '目标节点' : 'Target nodes', exact: true})).toHaveCount(0)
  await expect(settings.getByRole('heading', {name: zh ? '手动环境变量' : 'Manual environment variables', exact: true})).toBeVisible()
  await expect(publishTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('switch',{name:zh?'允许自动触发':'Allow automatic triggers'})).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true)
  await page.screenshot({path:`/tmp/gitops-${language}-${theme}-${width}.png`,fullPage:true})
  const reference=page.getByLabel(zh?'引用类型':'Reference type',{exact:true})
  await reference.click()
  const referenceMenu=page.locator('[data-slot="select-content"]:visible')
  await expect(referenceMenu).toBeVisible()
  await referenceMenu.evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))})
  const referenceAnchor=await reference.boundingBox(),referenceBounds=await referenceMenu.boundingBox()
  expect(Math.abs(referenceAnchor!.width-referenceBounds!.width)).toBeLessThanOrEqual(1)
  expect(referenceBounds!.y>=referenceAnchor!.y+referenceAnchor!.height-1||referenceBounds!.y+referenceBounds!.height<=referenceAnchor!.y+1).toBe(true)
  await page.getByRole('option',{name:'Branch',exact:true}).click()
  await page.getByRole('heading',{name:zh?'持续交付规则':'Continuous delivery rules',exact:true}).scrollIntoViewIfNeeded()
  expect(await page.getByRole('form',{name:zh?'交付项目配置':'Delivery project configuration',exact:true}).evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true)
  await page.screenshot({path:`/tmp/gitops-policy-${language}-${theme}-${width}.png`,fullPage:true})
 })
}
test('GitOps variable edits stay private and application uses the reviewed candidate',async({page})=>{
 const {writes}=await setup(page)
 await page.getByRole('tab',{name:'.env',exact:true}).click()
 await page.getByRole('button',{name:'Show variable values',exact:true}).click()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('private-value')
 await page.getByRole('button',{name:'Hide variable values',exact:true}).click()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('')
 await page.getByLabel('Variable value 1',{exact:true}).fill('edited-private')
 await page.getByRole('button',{name:'Save variables',exact:true}).click()
 await expect.poll(()=>writes.filter(row=>row.path.endsWith('/environment')).length).toBe(1)
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveAttribute('type','password')
})
test('GitOps review publishes a fixed plan and manual mode restores editing',async({page})=>{
 const {writes}=await setup(page)
 let completed = false
 await page.route('**/api/v1/tasks/apply-task', route => route.fulfill({
  json: {code: 0, message: '', data: {id: 'apply-task', status: completed ? 'success' : 'running', message: completed ? 'Completed' : 'Applying configuration'}},
 }))
 await page.getByRole('tab',{name:'Publish',exact:true}).click()
 await page.getByRole('button',{name:'Publish',exact:true}).click()
 const release = page.getByTestId('project-gitops').getByRole('region', {name: /^(Review this release|Release in progress|Release result)$/})
 await expect(release.getByRole('heading',{name:'Review this release',exact:true})).toBeVisible()
 await expect(page.getByRole('dialog')).toHaveCount(0)
 await expect(release).toContainText('a'.repeat(40))
 await expect(release.locator('[data-slot=checkbox]')).toHaveCount(0)
 await release.getByRole('button', {name: 'Collapse', exact: true}).click()
 await expect(release).toHaveCount(0)
 await page.getByRole('button', {name: 'Continue release', exact: true}).click()
 await expect(release.getByRole('heading', {name: 'Review this release', exact: true})).toBeVisible()
 expect(writes.filter(row => row.path.endsWith('/release-plans'))).toHaveLength(1)
 await release.getByRole('button',{name:'Publish to current node',exact:true}).click()
 await expect.poll(()=>writes.find(row=>row.path.endsWith('/confirm'))?.body).toEqual({node_ids:['local'],force_recreate:false})
 await expect(release.getByText('Applying configuration', {exact: true})).toBeVisible()
 await release.getByRole('button', {name: 'Continue in background', exact: true}).click()
 await expect(release).toHaveCount(0)
 await page.getByRole('button', {name: 'View release progress', exact: true}).click()
 await expect(release.getByText('Applying configuration', {exact: true})).toBeVisible()
 completed = true
 await expect(release.getByRole('heading',{name:'Release result',exact:true})).toBeVisible()
 await release.getByRole('button',{name:'Collapse',exact:true}).click()
 await page.getByRole('button',{name:'Release settings',exact:true}).click()
 await page.getByRole('button',{name:'Return to manual configuration',exact:true}).click()
 await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click()
 await page.getByRole('tab',{name:'Configuration',exact:true}).click()
 await expect(page.getByRole('button',{name:'Pull & recreate',exact:true})).toBeVisible()
})

test('CD environment conflict preserves edits across background configuration refresh',async({page})=>{
 const {writes,setRevision}=await setup(page)
 await page.getByRole('tab',{name:'.env',exact:true}).click()
 await page.getByLabel('Variable value 1',{exact:true}).fill('keep-my-edit')
 setRevision(2)
 await page.waitForResponse(async response=>response.url().endsWith('/gitops') && response.request().method()==='GET' && (await response.json()).data.revision===2)
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('keep-my-edit')
 await page.getByRole('button',{name:'Save variables',exact:true}).click()
 await expect(page.getByText('CD configuration changed',{exact:true})).toBeVisible()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('keep-my-edit')
 expect(writes.find(row=>row.path.endsWith('/environment'))?.body.expected_revision).toBe(1)
})
test('CD settings conflict retains the original version and repository draft',async({page})=>{
 const {writes,setRevision}=await setup(page)
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await page.getByRole('button',{name:/^(发布设置|Release settings)$/}).click()
 await page.getByLabel('Reference',{exact:true}).fill('my-draft')
 await page.getByRole('button', {name: 'Release settings', exact: true}).click()
 await expect(page.getByLabel('Reference', {exact: true})).toHaveCount(0)
 await page.getByRole('button', {name: 'Publish', exact: true}).click()
 await expect(page.getByLabel('Reference', {exact: true})).toHaveValue('my-draft')
 expect(writes).toHaveLength(0)
 setRevision(2)
 await page.waitForResponse(async response=>response.url().endsWith('/gitops') && response.request().method()==='GET' && (await response.json()).data.revision===2)
 await page.getByRole('button',{name:'Save settings only',exact:true}).click()
 await expect(page.getByText('CD configuration changed',{exact:true})).toBeVisible()
 await expect(page.getByLabel('Reference',{exact:true})).toHaveValue('my-draft')
 expect(writes.find(row=>row.path.endsWith('/gitops'))?.body.expected_revision).toBe(1)
})

test('CD and .env share unsaved variables and save to the same project environment',async({page})=>{
 const {writes}=await setup(page)
 await page.getByRole('tab',{name:'.env',exact:true}).click()
 await page.getByLabel('Variable value 1',{exact:true}).fill('same-private-draft')
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await page.getByRole('button',{name:/^(发布设置|Release settings)$/}).click()
 await expect(page.getByTestId('project-gitops').getByRole('region',{name:'Release settings',exact:true})).toBeVisible()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('same-private-draft')
 await page.getByRole('button',{name:'Add variable',exact:true}).click()
 await page.getByLabel('Variable name 2',{exact:true}).fill('EXTRA')
 await page.getByLabel('Variable value 2',{exact:true}).fill('extra-private')
 await page.getByRole('button',{name:'Release settings',exact:true}).click()
 await page.getByRole('tab',{name:'Configuration',exact:true}).click()
 await page.getByRole('tab',{name:'.env',exact:true}).click()
 await expect(page.getByLabel('Variable value 2',{exact:true})).toHaveValue('extra-private')
 await page.getByRole('button',{name:'Save variables',exact:true}).click()
 await expect.poll(()=>writes.find(row=>row.path.endsWith('/environment'))?.body.environment).toEqual([{name:'API_TOKEN',has_value:true,value:'same-private-draft'},{name:'EXTRA',value:'extra-private'}])
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await page.getByRole('button',{name:/^(发布设置|Release settings)$/}).click()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('')
 await page.getByRole('button',{name:'Show variable values',exact:true}).click()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('same-private-draft')
 await expect(page.getByLabel('Variable value 2',{exact:true})).toHaveValue('extra-private')
})

test('project settings save the shared delivery policy and environment with a fixed node',async({page})=>{
 const {writes}=await setup(page)
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await page.getByRole('switch',{name:'Automatic triggers',exact:true}).click()
 await expect(page.getByRole('switch',{name:'Automatic triggers',exact:true})).toBeChecked()
 await page.getByRole('button',{name:/^(发布设置|Release settings)$/}).click()
 await page.getByRole('radio',{name:/^Automatic publishing\b/}).click()
 await page.getByText('Advanced execution options', {exact: true}).click()
 await page.getByRole('checkbox',{name:/Automatically roll back failed deployments/}).click()
 await page.getByRole('checkbox',{name:'Enable repository webhook',exact:true}).click()
 await page.getByLabel('Webhook secret',{exact:true}).fill('rotated-webhook-secret')
 await page.getByLabel('Variable value 1',{exact:true}).fill('from-cd-settings')
 await page.getByRole('button',{name:'Save settings only',exact:true}).click()
 await expect.poll(()=>writes.find(row=>row.path.endsWith('/gitops'))?.body.reconcile_mode).toBe('auto')
 const saved=writes.find(row=>row.path.endsWith('/gitops'))!.body
 expect(saved.node_ids).toEqual(['local'])
 expect(saved).not.toHaveProperty('automation_enabled')
 expect(writes.find(row=>row.path.endsWith('/automation'))?.body.enabled).toBe(true)
 expect(saved.auto_rollback).toBe(true)
 expect(saved.webhook_secret).toBe('rotated-webhook-secret')
 expect(saved.environment).toEqual([{name:'API_TOKEN',has_value:true,value:'from-cd-settings'}])
 expect(writes.some(row=>row.path.endsWith('/apply')||row.path.endsWith('/check'))).toBe(false)
 await page.getByRole('tab',{name:'Configuration',exact:true}).click()
 await page.getByRole('tab',{name:'.env',exact:true}).click()
 await page.getByRole('button',{name:'Show variable values',exact:true}).click()
 await expect(page.getByLabel('Variable value 1',{exact:true})).toHaveValue('from-cd-settings')
})

test('initial repository connection reviews the original .env without deploying',async({page})=>{
 const {writes}=await setup(page,'en-US','dark',false)
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await expect(page.getByRole('heading',{name:'Project CD · Single-node delivery',exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'Review and import original .env',exact:true}).click()
 await expect(page.getByLabel('Variable name 1',{exact:true})).toHaveValue('APP_ENV')
 await page.getByRole('button',{name:'Save settings only',exact:true}).click()
 await expect.poll(()=>writes.find(row=>row.path.endsWith('/gitops'))?.body.environment).toEqual([{name:'APP_ENV',value:'production'}])
 expect(writes.find(row=>row.path.endsWith('/gitops'))?.body.reviewed_environment).toBe(true)
 expect(writes.some(row=>row.path.endsWith('/apply')||row.path.endsWith('/check'))).toBe(false)
})

test('first release saves settings and opens the fixed plan inline before confirming', async ({page}) => {
 const {writes} = await setup(page, 'en-US', 'dark', false)
 await page.getByRole('tab', {name: 'Publish', exact: true}).click()
 const project = page.getByTestId('project-gitops')
 const settings = project.getByRole('region', {name: 'Release settings', exact: true})
 const prepare = settings.getByRole('button', {name: 'Save and prepare first release', exact: true})
 await settings.getByRole('button', {name: 'Review and import original .env', exact: true}).click()
 await prepare.click()
 const release = project.getByRole('region', {name: 'Review this release', exact: true})
 await expect(release.getByRole('button', {name: 'Publish to current node', exact: true})).toBeEnabled()
 await expect(settings).toHaveCount(0)
 await expect(page.getByRole('dialog')).toHaveCount(0)
 expect(writes.map(row => row.path.split('/').pop())).toEqual(['gitops', 'release-plans'])
 expect(writes[0].body.reviewed_environment).toBe(true)
})

test('single-node and batch settings render the same sections except target nodes',async({page})=>{
 await setup(page)
 await page.getByRole('tab',{name:/^(发布|Publish)$/}).click()
 await page.getByRole('button',{name:/^(发布设置|Release settings)$/}).click()
 const single=await page.getByRole('form',{name:'Delivery project configuration',exact:true}).getByRole('heading').allTextContents()
 await page.route('**/api/v1/delivery-projects/app**',async route=>{
  const path=new URL(route.request().url()).pathname
  let data:unknown=[]
  if(path.endsWith('/configuration'))data={configured:true,repository:{clone_url:'https://git.example.test/app.git',ref_type:'branch',ref:'main',compose_files:['compose.yml'],environment_file:'',authentication:{source:'none'}},environment:[],node_ids:['local'],registry_credential_ids:[],reconcile_mode:'manual',automation_enabled:false,auto_rollback:false,sync_interval_seconds:300,deployment_timeout:120,webhook_enabled:false,desired_commit:'',observed_commit:''}
  else if(path.endsWith('/app'))data={id:1,name:'app',configured:true,node_ids:['local']}
  else if(path.endsWith('/drift'))data={nodes:[],status:'healthy',drifted:false}
  else if(path.endsWith('/records'))data={items:[],total:0,counts:{}}
  await route.fulfill({json:{code:0,message:'',data}})
 })
 await page.goto('/continuous-delivery/app')
 await page.getByRole('tab',{name:'Settings',exact:true}).click()
 const batch=await page.getByRole('form',{name:'Delivery project configuration',exact:true}).getByRole('heading').allTextContents()
 expect(batch.filter(title=>title!=='Target nodes').map(title=>title==='Targets & registry access'?'Registry credentials':title)).toEqual(single)
 await expect(page.getByRole('heading',{name:'Target nodes',exact:true})).toBeVisible()
})
