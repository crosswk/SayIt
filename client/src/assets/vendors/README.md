# Vendor logos

Used on the local speech model cards (voice engine page) to show who makes each model.

Source: [`@lobehub/icons-static-svg`](https://www.npmjs.com/package/@lobehub/icons-static-svg) 1.107.0 (MIT).
The logos themselves are trademarks of their owners (Alibaba Cloud, Qwen, NVIDIA);
they are shown only to identify the maker of each model.

Files are copied unchanged. To add a vendor, copy the `*-color.svg` from that package and map the
model id prefix in `modelVendor()` in `features/settings/LocalModeSection.tsx`.
