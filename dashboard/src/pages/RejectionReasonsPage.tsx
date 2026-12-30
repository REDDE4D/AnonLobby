// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui';
import { ManageReasonsTab } from '../components/rejectionReasons/ManageReasonsTab';
import { MapCustomReasonsTab } from '../components/rejectionReasons/MapCustomReasonsTab';

type TabId = 'manage' | 'map-custom';

const tabs: { id: TabId; label: string }[] = [
 { id: 'manage', label: 'Manage Reasons' },
 { id: 'map-custom', label: 'Map Custom Reasons' },
];

export default function RejectionReasonsPage() {
 const [searchParams, setSearchParams] = useSearchParams();
 const activeTab = (searchParams.get('tab') as TabId) || 'manage';

 const setTab = (tabId: TabId) => {
 const newParams = new URLSearchParams();
 newParams.set('tab', tabId);
 setSearchParams(newParams);
 };

 return (
 <div className="space-y-6">
 <PageHeader
 title="Rejection Reasons"
 description="Manage standard reasons and map custom entries"
 accentColor="var(--color-section-content)"
 />

 {/* Tab Bar */}
 <div className="glass-panel rounded-2xl p-1.5 flex gap-1">
 {tabs.map((tab) => (
 <button
 key={tab.id}
 onClick={() => setTab(tab.id)}
 className={`flex-1 px-4 py-2.5 text-[14px] font-medium rounded-xl transition-all duration-200 ${
 activeTab === tab.id
 ? 'bg-blue-500 text-white shadow-[var(--shadow-lg)] shadow-blue-500/25'
 : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 {tab.label}
 </button>
 ))}
 </div>

 {/* Tab Content */}
 {activeTab === 'manage' && <ManageReasonsTab />}
 {activeTab === 'map-custom' && <MapCustomReasonsTab />}
 </div>
 );
}
