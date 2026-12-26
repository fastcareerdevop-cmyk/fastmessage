import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Send } from 'lucide-react';
import {
  AudienceFilterCriteria,
  DEFAULT_FILTER_CRITERIA,
} from '../types/campaign';
import {
  AudienceFilterPanel,
  AudienceSelectionState,
} from '../components/AudienceFilterPanel';

export const AudienceManagementPage: React.FC = () => {
  const [criteria, setCriteria] = useState<AudienceFilterCriteria>({ ...DEFAULT_FILTER_CRITERIA, audienceSources: ['order_list'] });
  const [selection, setSelection] = useState<AudienceSelectionState>({
    selectionMode: 'manual',
    selectedContactKeys: [],
    excludedContactKeys: [],
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Audience Management</h1>
          <p className="text-sm text-slate-500">
            See and manage the people in each of your lists.
          </p>
        </div>
        <Link
          to="/admin/campaigns/create"
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm"
        >
          <Send size={16} /> Launch Campaign
        </Link>
      </div>

      <AudienceFilterPanel
        criteria={criteria}
        onCriteriaChange={setCriteria}
        selection={selection}
        onSelectionChange={setSelection}
        showAudienceSources={true}
        tableFilters={{ applied: true, setApplied: () => {} }}
        allowPreferenceToggle={true}
        allowDelete={true}
      />
    </div>
  );
};
