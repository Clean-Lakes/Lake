import {SegmentedControl} from './components/ui/segmented-control';
import type {SpecialistSummaryView} from './specialistReportSummary';

const summaryViewOptions: {value: SpecialistSummaryView; label: string}[] = [
  {value: 'concise', label: '简洁'},
  {value: 'detailed', label: '详细'},
];

export function SpecialistSummarySwitch({
  value,
  onChange,
}: {
  value: SpecialistSummaryView;
  onChange: (value: SpecialistSummaryView) => void;
}) {
  return (
    <SegmentedControl<SpecialistSummaryView>
      className="lake-summary-switch"
      options={summaryViewOptions}
      value={value}
      onChange={onChange}
      size="sm"
      variant="underline"
      kind="tabs"
      inlineStyles={false}
      aria-label="总结视图"
    />
  );
}
