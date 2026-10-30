<template><button @click="save">Save</button></template>
<script setup>
import { helper } from './lib.js';
const save = () => helper(1);
</script>
