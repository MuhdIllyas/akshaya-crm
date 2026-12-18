// Service Management: a type's own website. Empty = the service's website.

import React, { useId } from "react";

export default function TypeWebsiteField({ value, onChange, serviceWebsite, className }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        Website <span className="font-normal text-slate-500">(only if this type has its own)</span>
      </label>
      <input id={id} type="url" maxLength={500} placeholder={serviceWebsite || "https://"} value={value} onChange={(e) => onChange(e.target.value)} className={className} />
    </div>
  );
}
