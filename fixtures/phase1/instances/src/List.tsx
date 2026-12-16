import { Cards } from "./Cards";
import { Table } from "./Table";
import { Empty } from "./Empty";

export function List({ mobile, empty }: { mobile: boolean; empty?: typeof Empty }) {
  const View = mobile ? Cards : Table;
  const None = empty ?? Empty;
  return (
    <>
      <View />
      <None />
    </>
  );
}
