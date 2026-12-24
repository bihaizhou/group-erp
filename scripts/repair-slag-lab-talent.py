"""Repair the December 2026 training fixture. No credentials, production target or startup hook."""
import sys
import json
import subprocess
import uuid
from collections import Counter

DB = ['docker', 'exec', '-i', 'slag-lab-db-1', 'psql', '-X', '-qAt',
      '-v', 'ON_ERROR_STOP=1', '-U', 'trainer', '-d', 'slag_training']


def sql(statement):
    proc = subprocess.run(DB, input=statement, capture_output=True, encoding='utf8')
    if proc.returncode:
        raise SystemExit(proc.stderr.splitlines()[0][:220] if proc.stderr else 'psql error')
    return proc.stdout.strip()


def rows(query):
    return [json.loads(line) for line in sql('SELECT row_to_json(q) FROM (' + query + ') q;').splitlines()]


def quote(v):
    if v is None:
        return 'NULL'
    if isinstance(v, (dict, list)):
        v = json.dumps(v, ensure_ascii=False)
    return "'" + str(v).replace("'", "''") + "'"


def insert(table, values):
    batch.append('insert into '+table+' ('+','.join(values)+') values ('+
                 ','.join(map(quote, values.values()))+') on conflict(id) do nothing;')


def patch(table, row, **values):
    values['updated_at'] = '2026-12-23T18:00:00+08:00'
    batch.append('update '+table+' set '+','.join(k+'='+quote(v) for k,v in values.items())+
                 ' where id='+quote(row['id'])+' and revision='+str(int(row['revision']))+';')


def metric(a, b=None, factor=1, headline=False, column=False, goal=None, below=True, alarm=None):
    return dict(name='', left=a, op='/' if b else 'value', right=b or a, factor=factor,
                unit='%' if factor==100 else '', digits=(1 if factor==100 else 2) if b else 0,
                visible=True, headline=headline, column=column or headline,
                target=goal, threshold=alarm, direction='below' if below else 'above')


if __name__ != '__main__':
    raise SystemExit('CLI only')
if sql("select current_database()") != 'slag_training':
    raise SystemExit('Unexpected database')
subjects=rows("select id,code from org_subjects order by code")
if [s['code'] for s in subjects]!=['LAB-HQ']+['LAB-P0'+str(i) for i in range(1,6)]:
    raise SystemExit('Unexpected training scope')
if sql("select count(*) from hr_talent_boards where updated_by='training-fixture-v1'")!='0':
    print('Already applied. No changes.')
    raise SystemExit(0)
if sql("select count(*) from hr_talent_boards")!='0':
    raise SystemExit('Existing custom boards. Not overwriting.')
batch=["""BEGIN;
SET LOCAL standard_conforming_strings=on;
LOCK TABLE personnel_employees,hr_talent_boards,personnel_assignments,personnel_employments,hr_profiles,hr_models,hr_dimensions,hr_evaluations,hr_workforce_plans,hr_development_plans IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
IF current_database()<>'slag_training' OR EXISTS (SELECT FROM org_subjects WHERE code NOT LIKE 'LAB-%')
OR EXISTS (SELECT FROM hr_talent_boards) THEN RAISE EXCEPTION 'Not an empty training board'; END IF;
END $$;"""]
dims=rows("select id,name,revision from hr_dimensions where code in ('COMP-0','COMP-1','COMP-2','COMP-3') order by code")
models=rows("select id,name,revision from hr_models where code='SKILL-01'")
if len(dims)!=4 or len(models)!=1:
    raise SystemExit('Unexpected training model')
model=models[0]
items=[]
for d in dims:
    meta=dict(category='professional',definition=d['name']+'现场作业要求',
              standards=['需指导','可协助','可独立操作','能处理异常','可带教'],
              evidence='实操记录与主管复核',applicability='模拟项目')
    patch('hr_dimensions',d,data=meta)
    items.append(dict(dimensionId=d['id'],target=3,source='common'))
    d.update(meta, **items[-1],version=d['revision'])
patch('hr_models',model,data=dict(items=items,description='模拟项目通用技能'))
metrics=[metric('staff',headline=True),metric('budget',column=True),
         metric('vacant',headline=True),metric('excess',column=True),
         metric('ready','critical',100,True,goal=90,alarm=60),
         metric('onTime','due',100,True,goal=95,alarm=75),
         metric('reviewed','staff',100,column=True),metric('qualified','reviewed',100),
         metric('left','average',100),metric('early','newHires',100),
         metric('processed','average',goal=95),metric('sales','average'),
         metric('output','average'),metric('profit','average'),metric('labor','processed'),
         metric('average','processed',10000),metric('processed','hours'),
         metric('managers','staff',100),metric('partTime')]
axes=[dict(id=d['id'],axis='performance' if n in (1,2) else 'potential',
           weight=[40,65,35,60][n],target=3) for n,d in enumerate(dims)]
for i,subject in enumerate(subjects):
    sid=subject['id']
    cond=" where subject_id="+quote(sid)
    def records(table,prefix):
        return rows("select * from "+table+cond+" and code like "+quote(prefix+"-0"+str(i)+"-%")+" order by code")
    jobs=rows("select p.id,p.name from org_positions p join org_units u on u.id=p.unit_id where u.subject_id="+quote(sid)+" order by p.code")
    assignments=records('personnel_assignments','ASS')
    staff=records('personnel_employees','EMP')
    emp={e['id']:e for e in staff}
    assigned={a['person_id']:a for a in assignments}
    contracts=records('personnel_employments','CON')
    if len(staff)!=[14,52,48,48,48,48][i] or len(contracts)!=len(staff) or set(emp)!=set(assigned):
        raise SystemExit('Unexpected training employee count '+str(len(staff)))
    jobs_by_id={p['id']:p['name'] for p in jobs}
    for a in assignments:
        if 'primary' in a['data']:
            d=a['data']
            d['type']='primary' if d.pop('primary') else 'partTime'
            patch('personnel_assignments',a,data=d)
    for e in contracts:
        if 'type' not in e['data']:
            patch('personnel_employments',e,data=dict(e['data'],type='employee'))
    for r in records('hr_profiles','PRO'):
        if 'skills' in r['data']:
            patch('hr_profiles',r,data=dict(modelId=model['id'],strengths='、'.join(r['data']['skills']),
                  improvements='跨岗实操',extraItems=[],achievements=[],performance=[],grade=None))
    for r in records('hr_evaluations','EVA'):
        if r['status']!='approved':
            continue
        data=r['data']
        for v in data['ratings']:
            raw=v.pop('score')
            score=round(raw/20,1)
            v.update(selfScore=score,managerScore=score,confirmedScore=score,evidence='演练评分 '+str(raw)+'/100')
        data['summary']='演练数据，原百分制折算至五分制'
        person=emp[r['person_id']]
        snap=dict(model=dict(id=model['id'],name=model['name'],version=model['revision'],positionId=None),
                  person=dict(id=person['id'],name=person['name'],subjectId=sid),
                  dimensions=dims,assignments=[dict(id=assigned[person['id']]['id'],positionId=r['position_id'])],sources=[])
        patch('hr_evaluations',r,status='confirmed',data=data,snapshot=snap,status_changed_at=data['evaluationDate'])
    for n,r in enumerate(records('hr_development_plans','DEV')):
        if r['status']!='active' or n%4==3:
            continue
        data=r['data']
        data['dueDate']='2026-12-'+str(12+n%9)
        done=n%7!=0
        if done:
            data.update(result='演练实操复核通过',progress='已完成')
        patch('hr_development_plans',r,data=data,status='completed' if done else 'active',status_changed_at='2026-12-11' if done else '2026-11-18')
    for r in records('hr_workforce_plans','HC'):
        period=r['data']['period']
        start=f"2026-{int(period[-1])*3-2:02d}-01"
        ref=r['position_id']
        base=[a['id'] for a in assignments if a['position_id']==ref]
        item=dict(positionId=ref,requested=16,approved=16,dueDate=f"2026-{int(period[-1])*3:02d}-28",
                  approach='recruit',cost=0,basis='四班轮岗',owner='项目人事')
        data=dict(period=period,baselineDate=start,basis='四班轮岗',previousId=None,
                  items=[item],progress='',taskResults=[])
        snap=dict(baselineDate=start,items=[dict(item,baselineAssignmentIds=base,
                  baseline=len(base),positionName=jobs_by_id[ref])])
        patch('hr_workforce_plans',r,data=data,snapshot=snap)

    counts=Counter(a['position_id'] for a in assignments)
    certs={'机修电工':'电工作业证','装载机司机':'装载机操作证'}
    managers={'项目经理/厂长','生产班组长','生产与设备主管','集团组织人资总监','集团财务总监'}
    key={'项目经理/厂长','生产与设备主管','机修电工','项目安环专员','集团组织人资总监','集团财务总监'}
    owner='项目人事' if i else '集团人资'
    roles=[]
    bench=[]
    for ref,count in counts.items():
        name=jobs_by_id[ref]
        manage=name in managers
        category='管理' if manage else ('生产技术' if name in certs or name=='分选操作工' else '综合支持')
        extra=(i%3+1 if name=='机修电工' else (-1 if name=='装载机司机' else 0))
        roles.append(dict(id=ref,category=category,budget=count+extra,critical=name in key,
                     management=manage,certificate=certs.get(name,''),owner=owner,deadline='2027-01-15'))
        if name in key:
            n=len(bench)
            level=['now','training','future','now'][(i+n)%4]
            candidates=[pid for pid in emp if assigned[pid]['position_id']!=ref]
            bench.append(dict(id=ref,personId=candidates[n],level=level,eta='2027-03-15' if level!='now' else None,
                              owner=owner,evidence='演练：轮岗记录及主管复核'))
    details=[]
    for n,pid in enumerate(emp):
        ref=assigned[pid]['position_id']
        alt=next(a for a in counts if a!=ref)
        license_name=certs.get(jobs_by_id[ref],'')
        details.append(dict(id=pid,birthYear=1974+(n*7+i)%28,skills=jobs_by_id[ref],
                       otherJobs=[alt] if n%4==0 else [],promotion='2026-12-03' if n==0 else None,
                       license=license_name,expiry=(['2026-12-20','2027-01-10','2027-11-30'][(i+n)%3]
                                                   if license_name else None)))
    if i:
        # No login creation or account reassignment. Retain every existing primary seat.
        def ident(label):
            return str(uuid.uuid5(uuid.NAMESPACE_URL,subject['code']+'/talent-fixture/'+label))
        def add(table,label,**values):
            insert(table,dict(id=ident(label),code=f'TRAIN-{i}-{label}',name=f'演练流动样本{i}',
                         subject_id=sid,created_by=staff[0]['created_by'],created_at='2026-09-12',
                         updated_at='2026-12-10',status_changed_at='2026-12-10',**values))
        ref=next(r['id'] for r in roles if r['critical'] and not r['management'])
        pid=ident('EMP')
        add('personnel_employees','EMP',status='inactive',data=dict(education='专科',location='项目现场'))
        add('hr_profiles','PRO',status='inactive',person_id=pid,data=dict(modelId=model['id']))
        start='2026-09-12' if i%2 else '2026-12-02'
        end='2026-10-20' if i==1 else '2026-12-10'
        for table,label,kind in [('personnel_employments','CON','employee'),('personnel_assignments','ASS','primary')]:
            add(table,label,status='inactive',person_id=pid,position_id=ref if kind=='primary' else None,
                data=dict(type=kind,startDate=start,endDate=end))
        extra=next(e['id'] for e in staff if not e.get('account_id'))
        alt=next(a for a in counts if a!=assigned[extra]['position_id'] and jobs_by_id[a]=='生产统计员')
        add('personnel_assignments','PT',status='active',person_id=extra,position_id=alt,
            data=dict(type='partTime',startDate='2026-10-01',endDate=None,location='生产现场'))

    def series(date,value,source,where):
        q=f"select substr(cast({date} as text),1,7) m,sum({value})::float n from {source} where {where} group by 1"
        return {r['m']:r['n'] for r in rows(q)}
    base='subject_id='+quote(sid)
    tonnes=series('report_date','processed_quantity::numeric','prd_shift_reports',base+" and status='confirmed'")
    sales=series('d.occurred_on','r.amount::numeric','sales_receivables r join stock_documents d on r.document_id=d.id and r.subject_id=d.subject_id',
                 'r.'+base+" and r.status<>'void'")
    shifts=series('work_date','1','prd_attendance_records',base+" and status='present'")
    overtime=series('business_date','hours::numeric','prd_overtime_requests',base+" and status='approved'")
    fees=series('business_date','amount::numeric','prd_slag_weighbills',base+" and settlement_mode='disposal_fee' and status='recorded'")
    for k in range(1,13):
        m=f'2026-{k:02d}'
        amount=sales.get(m,0)
        revenue=round(amount+(fees.get(m) or 0),2)
        labor=len(staff)*(6500+i*150+k*15)
        values=dict(processed=tonnes.get(m,0),sales=amount,output=round(amount*1.04,2),revenue=revenue,
                    profit=round(revenue*.28-labor,2),labor=labor,hours=None,external=i%3,
                    shifts=int(shifts.get(m,0)),extra=overtime.get(m,0))
        layout=dict(group='生产项目' if i else '总部',shiftHours=8,reviewMonths=12,warnDays=30,earlyDays=90,
                    performance=[4,4.4],potential=[3.9,4.4],axes=axes,jobs=roles,successors=bench,people=details,
                    metrics=metrics,inputs=values,basis='演练：班报、应收及考勤汇总，成本、产值、利润及外协为模拟值')
        insert('hr_talent_boards',dict(id=sid+'/'+m,subject_id=sid,period=m,version=1,layout=layout,
               frozen=None,updated_by='training-fixture-v1',updated_at='2026-12-23T18:00:00+08:00'))
batch.append("""DO $$ BEGIN
IF (SELECT count(*) FROM personnel_assignments WHERE data->>'type'='primary' AND status='active')<>258
OR (SELECT count(*) FROM hr_evaluations WHERE status='confirmed' AND data->'ratings'->0->>'confirmedScore' IS NOT NULL)<>1032
OR (SELECT count(*) FROM personnel_assignments WHERE data->>'type'='partTime')<>5
OR (SELECT count(*) FROM hr_workforce_plans WHERE data->'items' IS NOT NULL)<>20
OR (SELECT count(*) FROM hr_talent_boards)<>72
THEN RAISE EXCEPTION 'Unexpected training row counts'; END IF;
END $$;""")
apply=sys.argv[1:]==['--apply']
batch.append('COMMIT;' if apply else 'ROLLBACK;')
sql('\n'.join(batch))
print('Training fixture verified: 258 primary, 5 secondary, 1032 reviews, 20 plans, 72 boards.', 'Committed' if apply else 'Rolled back')
