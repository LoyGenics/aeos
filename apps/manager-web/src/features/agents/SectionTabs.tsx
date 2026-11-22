import { TabNav } from '../../components/TabNav';
import { paths } from '../../lib/routes';

const TABS = [
  { label: 'Agents', to: paths.agents() },
  { label: 'Roles', to: paths.roles() },
  { label: 'Capabilities', to: paths.capabilities() },
];

/** Secondary navigation inside "Agents & Skills". */
export function SectionTabs() {
  return <TabNav label="Agents & Skills" items={TABS} />;
}
