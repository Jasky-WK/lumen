import { useState } from 'react';
import { useApp } from '../app/store';
import { INTERNAL_FILES } from '../lib/data';

type FolderDef = { name: string; icon: string; count?: string };

const TOP_FOLDERS: FolderDef[] = [
  { name: '全部文件', icon: '#i-grid', count: '24' },
  { name: '最近', icon: '#i-clock' },
  { name: '收藏', icon: '#i-spark', count: '3' },
];

const SUB_FOLDERS: FolderDef[] = [
  { name: '工作资料', icon: '#i-folder', count: '8' },
  { name: '生活记录', icon: '#i-folder', count: '6' },
  { name: '证件与合同', icon: '#i-folder', count: '4' },
  { name: '回收站', icon: '#i-file', count: '2' },
];

const OPEN_ALL_FOLDERS = new Set(['全部文件', '最近', '收藏', '回收站']);

export function FilesPage() {
  const { showToast } = useApp();
  const [activeFolder, setActiveFolder] = useState('全部文件');
  const [search, setSearch] = useState('');
  const [fileFilter, setFileFilter] = useState<'all' | 'private'>('all');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [listMode, setListMode] = useState(false);
  const [customFolders, setCustomFolders] = useState<string[]>([]);

  const setVisibleBy = (predicate: (file: (typeof INTERNAL_FILES)[number]) => boolean) => {
    const hidden = new Set<string>();
    INTERNAL_FILES.forEach((file) => {
      if (!predicate(file)) hidden.add(file.id);
    });
    setHiddenIds(hidden);
  };

  const clickFolder = (name: string) => {
    setActiveFolder(name);
    setVisibleBy((file) => OPEN_ALL_FOLDERS.has(name) || file.folder === name);
    showToast(`已打开「${name}」`);
  };

  const changeSearch = (value: string) => {
    setSearch(value);
    const term = value.toLowerCase();
    setVisibleBy((file) => file.name.toLowerCase().includes(term));
  };

  const clickFileFilter = (value: 'all' | 'private') => {
    setFileFilter(value);
    setVisibleBy((file) => value === 'all' || file.isPrivate === true);
  };

  const clickFileCard = (id: string, name: string, isPrivate: boolean) => {
    if (isPrivate) {
      const willReveal = !revealedIds.has(id);
      setRevealedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      showToast(willReveal ? '已显示私密文件名称' : '已隐藏私密文件名称');
    } else {
      showToast(`打开预览：${name}`);
    }
  };

  const toggleListView = () => {
    const next = !listMode;
    setListMode(next);
    showToast(next ? '已切换列表视图' : '已切换网格视图');
  };

  const newFolder = () => {
    const name = window.prompt('新文件夹名称');
    const trimmed = name ? name.trim() : '';
    if (!trimmed) return;
    setCustomFolders((prev) => [...prev, trimmed]);
    showToast('文件夹已创建');
  };

  return (
    <section className="view" id="view-files">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <i className="date-dot"></i>上传即归档，随时找回
          </div>
          <h1>文件柜</h1>
          <p>合同、图片和重要资料，都有自己的位置。</p>
        </div>
        <button
          className="btn primary"
          id="upload-btn"
          onClick={() => showToast('演示模式：上传入口已就绪，可连接实际文件柜')}
        >
          <svg>
            <use href="#i-upload" />
          </svg>
          上传文件
        </button>
      </div>

      <div className="file-layout">
        <aside className="folder-panel">
          <div className="folder-head">
            我的文件{' '}
            <button className="icon-btn" id="new-folder" aria-label="新建文件夹" onClick={newFolder}>
              <svg>
                <use href="#i-plus" />
              </svg>
            </button>
          </div>
          {TOP_FOLDERS.map((folder) => (
            <button
              key={folder.name}
              className={`folder-btn${activeFolder === folder.name ? ' active' : ''}`}
              data-folder={folder.name}
              onClick={() => clickFolder(folder.name)}
            >
              <svg>
                <use href={folder.icon} />
              </svg>
              {folder.name}
              {folder.count ? <span>{folder.count}</span> : null}
            </button>
          ))}
          <div className="folder-head" style={{ paddingTop: 17 }}>
            文件夹
          </div>
          {SUB_FOLDERS.map((folder) => (
            <button
              key={folder.name}
              className={`folder-btn${activeFolder === folder.name ? ' active' : ''}`}
              data-folder={folder.name}
              onClick={() => clickFolder(folder.name)}
            >
              <svg>
                <use href={folder.icon} />
              </svg>
              {folder.name}
              {folder.count ? <span>{folder.count}</span> : null}
            </button>
          ))}
          {customFolders.map((name) => (
            <button
              key={name}
              className="folder-btn"
              data-folder={name}
              onClick={() => showToast(`已打开「${name}」`)}
            >
              <svg>
                <use href="#i-folder" />
              </svg>
              {name}
            </button>
          ))}
        </aside>

        <section className="files-panel">
          <div className="file-tools">
            <div className="search-inline">
              <svg>
                <use href="#i-search" />
              </svg>
              <input
                id="file-search"
                placeholder="按文件名搜索"
                value={search}
                onChange={(e) => changeSearch(e.target.value)}
              />
            </div>
            <button
              className={`filter-chip${fileFilter === 'all' ? ' active' : ''}`}
              data-file-filter="all"
              onClick={() => clickFileFilter('all')}
            >
              全部
            </button>
            <button
              className={`filter-chip${fileFilter === 'private' ? ' active' : ''}`}
              data-file-filter="private"
              onClick={() => clickFileFilter('private')}
            >
              私密
            </button>
            <div className="view-toggle">
              <button className="active" aria-label="网格视图">
                <svg>
                  <use href="#i-grid" />
                </svg>
              </button>
              <button aria-label="列表视图" id="list-view-toggle" onClick={toggleListView}>
                <svg>
                  <use href="#i-list" />
                </svg>
              </button>
            </div>
          </div>

          <div
            className="dropzone"
            id="dropzone"
            onClick={() => showToast('演示模式不读取本地文件；上传流程可在产品中使用')}
          >
            <svg>
              <use href="#i-upload" />
            </svg>
            <strong>把文件拖到这里，或点击上传</strong>
            <small>支持任意文件；图片、PDF、文本可预览，单文件上限 200 MB</small>
          </div>

          <div
            className="file-grid"
            id="file-grid"
            style={listMode ? { gridTemplateColumns: '1fr' } : undefined}
          >
            {INTERNAL_FILES.map((file) => {
              const isPrivate = file.isPrivate === true;
              const revealed = revealedIds.has(file.id);
              const previewClass =
                file.kind === 'pdf' ? 'file-preview pdf' : file.kind === 'image' ? 'file-preview image' : 'file-preview';
              return (
                <article
                  key={file.id}
                  className={`file-card${isPrivate ? ' private' : ''}${isPrivate && revealed ? ' revealed' : ''}`}
                  data-file={file.name}
                  data-kind={file.kind}
                  data-folder={file.folder}
                  data-private={isPrivate ? 'true' : undefined}
                  style={hiddenIds.has(file.id) ? { display: 'none' } : undefined}
                  onClick={() => clickFileCard(file.id, file.name, isPrivate)}
                >
                  <div className={previewClass}>
                    <span className="file-badge">{file.badge}</span>
                    <svg>
                      <use href={file.kind === 'image' ? '#i-image' : '#i-file'} />
                    </svg>
                  </div>
                  <div className="file-title">{file.name}</div>
                  <div className="file-info">{file.info}</div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </section>
  );
}
