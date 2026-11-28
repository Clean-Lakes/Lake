import {useRef,useState,type FormEvent} from 'react';
import type {FirstProjectInput} from '../../shared/contracts';
import {lakeAvatarDefinition,type LakeAvatarName} from '../../shared/specialist-avatars';
import {readableError} from './api';
import {Glyph} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import './firstRunOnboarding.css';

const firstRunAvatars = ['flamingo', 'kingfisher', 'swift', 'fox', 'owl'] as const;

type Props = {
  editing: boolean;
  disabled: boolean;
  modelConfigured: boolean;
  onEditing: (value: boolean) => void;
  onModels: () => void;
  onCreate: (input: FirstProjectInput) => Promise<void>;
};

export function FirstRunOnboarding({editing,disabled,modelConfigured,onEditing,onModels,onCreate}:Props) {
  const [projectName,setProjectName] = useState('');
  const [name,setName] = useState('发布专员');
  const [duties,setDuties] = useState('整理发布前检查项、验证方式和回滚条件。');
  const [avatarId,setAvatarId] = useState<LakeAvatarName>('kingfisher');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const entryButton = useRef<HTMLButtonElement>(null);
  const saving = useRef(false);
  const request = useRef<{signature:string;id:string} | null>(null);
  const projectReady = !!projectName.trim() && !disabled && !busy;
  const specialistReady = !!(name.trim() && duties.trim());
  const titleId = editing ? 'first-run-form-title' : 'first-run-title';
  const avatarLabelId = 'first-run-avatar-label';

  async function create(withSpecialist: boolean) {
    if (saving.current || !projectReady || (withSpecialist && !specialistReady)) return;
    const draft = {
      name: projectName.trim(),
      ...(withSpecialist && {specialist: {name: name.trim(), duties: duties.trim(), avatarId}}),
    };
    const signature = JSON.stringify(draft);
    if (request.current?.signature !== signature) request.current = {signature, id: crypto.randomUUID()};
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onCreate({...draft, requestId: request.current.id});
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void create(true);
  }

  const avatarPicker = <div className="first-run-avatar-field">
    <span id={avatarLabelId}>{editing ? '头像' : '首位专员头像'}</span>
    <div className="first-run-avatars" role="group" aria-labelledby={avatarLabelId}>
      {firstRunAvatars.map(id => {
        const label = lakeAvatarDefinition(id).name;
        return <button key={id} type="button" className="first-run-avatar" disabled={disabled || busy}
          aria-label={label} title={label} aria-pressed={avatarId === id} onClick={() => setAvatarId(id)}>
          <SuperRoleAvatar avatarId={id} size={29} motion="still"/>
        </button>;
      })}
    </div>
  </div>;

  return <section className={`first-run${editing ? ' is-editing' : ''}`} aria-labelledby={titleId}>
    {editing ? <form className="first-run-content first-run-form" onSubmit={submit} aria-busy={busy}>
      <h1 id={titleId}>建立第一个项目</h1>
      <label className="first-run-field">项目名称
        <input autoFocus required maxLength={80} disabled={disabled || busy}
          placeholder="例如「生产运维」" value={projectName} onChange={event => setProjectName(event.target.value)}/>
      </label>
      <fieldset className="first-run-specialist">
        <legend>首位专员</legend>
        <div className="first-run-profile">
          {avatarPicker}
          <label className="first-run-field">名称
            <input required maxLength={128} disabled={disabled || busy}
              value={name} onChange={event => setName(event.target.value)}/>
          </label>
          <label className="first-run-field">角色描述
            <textarea required maxLength={4096} rows={2} disabled={disabled || busy}
              value={duties} onChange={event => setDuties(event.target.value)}/>
          </label>
        </div>
      </fieldset>
      {error && <p className="first-run-error" role="alert">{error}</p>}
      <footer className="first-run-actions first-run-form-actions">
        <button type="button" className="first-run-secondary" disabled={busy} onClick={() => {
          onEditing(false);
          requestAnimationFrame(() => entryButton.current?.focus({preventScroll:true}));
        }}>返回</button>
        <button type="button" className="first-run-secondary" disabled={!projectReady}
          onClick={() => void create(false)}>稍后添加专员</button>
        <button type="submit" className="first-run-primary" disabled={!projectReady || !specialistReady}>
          {busy ? '正在创建…' : '创建项目和专员'}<Glyph name="arrow" size={15}/>
        </button>
      </footer>
    </form> : <div className="first-run-content first-run-intro">
      <h1 id={titleId}>和专员一起开始</h1>
      {avatarPicker}
      <div className="first-run-actions">
        <button ref={entryButton} type="button" className="first-run-primary" disabled={disabled}
          onClick={() => onEditing(true)}>创建项目和专员<Glyph name="arrow" size={15}/></button>
        <button type="button" className="first-run-secondary" disabled={disabled}
          onClick={onModels}>{modelConfigured ? '管理模型' : '先连接模型'}</button>
      </div>
    </div>}
    <figure className="first-run-scene" aria-hidden="true">
      <img src="/brand/lake-onboarding.webp" alt="" width={840} height={1050} draggable={false}/>
    </figure>
  </section>;
}
