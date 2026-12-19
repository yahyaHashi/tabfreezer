import { defineBackground } from 'wxt/utils/define-background';
import { Controller } from '@/lib/controller';

export default defineBackground(() => {
  new Controller().register();
});
