import { EmptyBox } from "../components/common";
import { Page } from "../components/layout";
import type { Screen } from "../store";

export function Placeholder({ screen }: { screen: Screen }) {
  return (
    <Page title={screen}>
      <EmptyBox title="This screen is not ready yet" />
    </Page>
  );
}
