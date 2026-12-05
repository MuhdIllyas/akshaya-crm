// src/components/files/FormFieldsPanel.jsx
// Left panel of the PDF form filler: one input per spot to fill on the form. What staff type
// here shows on the form straight away. In "Edit fields" mode (admin for global forms, staff
// for their own centre's forms) the list renames, retypes and removes fields instead.
import React, { useMemo, useState } from 'react';
import { FiEdit2, FiPlus, FiTrash2, FiCheckSquare, FiType, FiChevronDown, FiSave, FiX, FiList } from 'react-icons/fi';
import { readingOrder } from './formFieldDetect';
import { MALAYALAM_FONT_CSS, hasMalayalam } from './malayalamFont';

const FONT_CSS = 'Helvetica, Arial, sans-serif';

const FormFieldsPanel = ({
  fields, values, activeId, canEdit, editMode, saving, adding, error,
  onValue, onFocusField, registerInput,
  onStartEdit, onCancelEdit, onSaveEdit, onChangeField, onDeleteField, onAddField,
  onClose,
}) => {
  const [showMore, setShowMore] = useState(false);

  // Fields staff actually use first (most used on top); the rest under "More fields".
  // Until anything has been used, everything is listed in reading order.
  const { main, more } = useMemo(() => {
    const ordered = [...fields].sort(readingOrder);
    if (editMode) return { main: ordered, more: [] };
    const used = ordered.filter(f => f.uses > 0).sort((a, b) => (b.uses - a.uses) || readingOrder(a, b));
    if (!used.length) return { main: ordered, more: [] };
    // A field with a value typed this time stays in the main list even if it was rarely used.
    const rest = ordered.filter(f => !(f.uses > 0));
    const filledRest = rest.filter(f => values[f.id]);
    return { main: [...used, ...filledRest], more: rest.filter(f => !values[f.id]) };
  }, [fields, values, editMode]);

  const filledCount = fields.filter(f => (f.kind === 'tick' ? values[f.id] === true : String(values[f.id] || '').trim())).length;

  const labelOf = (f, i) => f.label || `Field ${i + 1}${fields.some(o => o.page > 0) ? ` (page ${f.page + 1})` : ''}`;

  const fillRow = (f, i) => {
    const active = f.id === activeId;
    if (f.kind === 'tick') {
      return (
        <label key={f.id}
          className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer ${active ? 'bg-sky-50 ring-1 ring-sky-300' : 'hover:bg-slate-50'}`}>
          <input type="checkbox" checked={values[f.id] === true}
            onChange={e => onValue(f.id, e.target.checked)}
            onFocus={() => onFocusField(f.id)}
            className="h-4 w-4 accent-navy-700" />
          <span className="text-xs text-slate-700 leading-snug">{labelOf(f, i)}</span>
        </label>
      );
    }
    const v = values[f.id] || '';
    return (
      <div key={f.id} className={`px-3 py-1.5 rounded-lg ${active ? 'bg-sky-50 ring-1 ring-sky-300' : ''}`}>
        <label htmlFor={`tfin-${f.id}`} className="block text-[11px] font-medium text-slate-500 mb-0.5 truncate" title={f.label}>
          {labelOf(f, i)}
        </label>
        <input id={`tfin-${f.id}`} type="text" value={v} spellCheck={false}
          onChange={e => onValue(f.id, e.target.value)}
          onFocus={e => { onFocusField(f.id); registerInput({ el: e.target, tfield: f.id }); }}
          className="w-full px-2 py-1.5 rounded-md border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-500/40 focus:border-navy-500"
          style={{ fontFamily: hasMalayalam(v) ? MALAYALAM_FONT_CSS : FONT_CSS }} />
      </div>
    );
  };

  const editRow = (f, i) => {
    const active = f.id === activeId;
    return (
      <div key={f.id} onClick={() => onFocusField(f.id)}
        className={`px-3 py-2 rounded-lg space-y-1.5 ${active ? 'bg-sky-50 ring-1 ring-sky-300' : 'hover:bg-slate-50'}`}>
        <div className="flex items-center gap-1.5">
          <input type="text" value={f.label} placeholder={`Field ${i + 1}`}
            onChange={e => onChangeField(f.id, { label: e.target.value })}
            onFocus={() => onFocusField(f.id)}
            className="flex-1 min-w-0 px-2 py-1 rounded-md border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-navy-500/40"
            style={{ fontFamily: hasMalayalam(f.label) ? MALAYALAM_FONT_CSS : FONT_CSS }} />
          <button type="button" title="Remove this field" onClick={e => { e.stopPropagation(); onDeleteField(f.id); }}
            className="p-1.5 rounded text-rose-600 hover:bg-rose-50"><FiTrash2 className="h-3.5 w-3.5" /></button>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <button type="button" onClick={e => { e.stopPropagation(); onChangeField(f.id, { kind: f.kind === 'tick' ? 'text' : 'tick' }); }}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 hover:bg-white">
            {f.kind === 'tick' ? <><FiCheckSquare className="h-3 w-3" /> Tick box</> : <><FiType className="h-3 w-3" /> Text</>}
          </button>
          {f.uses > 0 && <span>used {f.uses}×</span>}
          {f.source === 'learned' && <span className="text-amber-600">learned</span>}
          {fields.some(o => o.page > 0) && <span className="ml-auto">page {f.page + 1}</span>}
        </div>
      </div>
    );
  };

  return (
    <aside className="flex flex-col w-72 max-w-[85vw] h-full bg-white border-r border-slate-200">
      <div className="px-3 py-2.5 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <FiList className="h-4 w-4 text-navy-700" />
          <h3 className="flex-1 text-sm font-semibold text-slate-800">{editMode ? 'Edit fields' : 'Form fields'}</h3>
          {!editMode && canEdit && (
            <button type="button" onClick={onStartEdit} title="Rename, move or remove fields"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-navy-700 hover:bg-navy-500/10">
              <FiEdit2 className="h-3 w-3" /> Edit
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} title="Hide fields" className="p-1 rounded text-slate-400 hover:bg-slate-100 md:hidden">
              <FiX className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="mt-0.5 text-[11px] text-slate-500 leading-snug">
          {editMode
            ? 'Drag a box on the form to move it, its corner to resize. Click the form to place a new field.'
            : fields.length
              ? `${filledCount} of ${fields.length} filled · blank fields are not printed`
              : 'No fields found yet.'}
        </p>
        {editMode && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" onClick={() => onAddField('text')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold ${adding === 'text' ? 'bg-amber-100 border-amber-300 text-amber-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
              <FiPlus className="h-3 w-3" /> Text field
            </button>
            <button type="button" onClick={() => onAddField('tick')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold ${adding === 'tick' ? 'bg-amber-100 border-amber-300 text-amber-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
              <FiPlus className="h-3 w-3" /> Tick box
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto py-2 space-y-0.5">
        {!fields.length && !editMode && (
          <p className="px-3 py-2 text-xs text-slate-500 leading-relaxed">
            Click on the form to type where needed. The spots you fill are remembered, so they show up here next time.
          </p>
        )}
        {main.map((f, i) => (editMode ? editRow(f, i) : fillRow(f, i)))}
        {more.length > 0 && (
          <div className="pt-1">
            <button type="button" onClick={() => setShowMore(s => !s)}
              className="w-full flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-slate-500 hover:text-slate-700">
              <FiChevronDown className={`h-3.5 w-3.5 transition-transform ${showMore ? 'rotate-180' : ''}`} />
              More fields ({more.length})
            </button>
            {showMore && more.map((f, i) => fillRow(f, main.length + i))}
          </div>
        )}
      </div>

      {editMode && (
        <div className="px-3 py-2.5 border-t border-slate-100 space-y-1.5">
          {error && <p className="text-[11px] text-rose-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onSaveEdit} disabled={saving}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-navy-700 text-white text-xs font-semibold hover:bg-navy-800 disabled:opacity-50">
              {saving ? <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <FiSave className="h-3.5 w-3.5" />}
              Save fields
            </button>
            <button type="button" onClick={onCancelEdit} disabled={saving}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Cancel
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};

export default FormFieldsPanel;
