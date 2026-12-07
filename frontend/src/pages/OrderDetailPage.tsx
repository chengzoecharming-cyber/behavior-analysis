import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@douyinfe/semi-ui";
import { IconArrowLeft } from "@douyinfe/semi-icons";
import OrderDetailView from "../components/oa/OrderDetailView";

/** 独立详情页（/orders/:id）：复用与列表页抽屉一致的详情视图 */
export default function OrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  return (
    <div style={{ padding: 24, background: "#fff", minHeight: "100%" }}>
      <Button
        icon={<IconArrowLeft />}
        theme="borderless"
        onClick={() => navigate("/orders")}
        style={{ marginBottom: 8 }}
      >
        返回列表
      </Button>
      {id ? <OrderDetailView id={Number(id)} /> : null}
    </div>
  );
}
