import type { ChannelAdapter } from "@workbench/services/channels/runtime";
import { buildCiyuanChannel, useCiyuanStore } from "./store";

/** 词元创作的只读渠道适配器：模型列表完全由 /api/canvas/bootstrap 下发，不开放前端编辑与密钥写入。 */
export function createCiyuanChannels(): ChannelAdapter {
    const currentChannel = () => {
        const models = useCiyuanStore.getState().models;
        return models.length ? [buildCiyuanChannel(models)] : [];
    };
    return {
        async load() {
            return currentChannel();
        },
        async save() {
            return currentChannel();
        },
        async listModels() {
            return useCiyuanStore.getState().models.map((model) => model.id);
        },
    };
}
