import { EmptyBox } from "../components/common";
import { Header } from "../components/layout";
import type { Screen } from "../store";

export function Placeholder({ screen }: { screen: Screen }) {
  return (
    <>
      <Header title={screen} />
      <EmptyBox title="Màn hình này đang được làm." />
    </>
  );
}
