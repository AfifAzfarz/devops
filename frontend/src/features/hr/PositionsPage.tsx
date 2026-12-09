import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/layout/PageHeader';
import { JobTitlesPanel } from '@/features/admin/JobTitlesPanel';
import { PositionsPanel } from '@/features/admin/PositionsPanel';

/** Standalone Home → Human Resources → Positions surface for the shared
 *  position/grade/job-description catalogue. */
export function PositionsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Positions"
        description="Positions carry the grade. Job titles are the functional name a person holds, and can be shared across positions."
      />
      <Card>
        <CardContent className="p-0">
          <JobTitlesPanel />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-0">
          <PositionsPanel />
        </CardContent>
      </Card>
    </div>
  );
}
